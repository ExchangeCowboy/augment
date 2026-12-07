"""Build a clean offline distribution from verified generated code and source defaults.

Run install:local first. Never include the installed identity/settings/memory.
The app/runtime state exclusion is anchored: app/prompts/runtime is required code.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tarfile
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_identity import identity
from package_audit import audit_tree


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fingerprint(path):
    info = path.stat()
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def unchanged(guards):
    for path, expected in guards.items():
        try:
            if fingerprint(path) == expected:
                continue
        except OSError:
            pass
        raise ValueError(f'Release input changed during build: {path}')


def excluded(relative):
    parts = relative.parts
    return (relative.name == '.shipped-guides.json' or parts[:2] in [("app", "runtime"), ("app", "logs"), ("app", "temp")]
            or parts[:2] == ("config", "webui-auth")
            or parts[:2] == ("config", "custom-api.key")
            or any(p in {"__pycache__", ".revisions", "revisions"} for p in parts))


def public_metadata(member):
    # Build-account names/IDs are not runtime inputs or public attribution.
    member.uid = member.gid = 0
    member.uname = member.gname = ''
    return member


def build(workspace, output, ledger=None, build_id=None):
    source, installed = workspace / "code", workspace / "augment"
    if (ledger is None) != (build_id is None):
        raise ValueError('Both --ledger and --build are required for a numbered build')
    metadata = identity(workspace, ledger, build_id) if ledger else None
    # Generated entry points/dependency locks must match the reserved source too.
    package = json.loads((source / 'package.json').read_text())
    package['scripts'] = {'start': 'node cli.ts'}
    if json.loads((installed / 'app/package.json').read_text()) != package:
        raise ValueError('Generated package.json differs from source')
    for name in ('package-lock.json', 'INSTALLATION.md', 'augment.cmd', 'start.ps1',
                 'install.cmd', 'install.ps1', 'install-command.ps1', 'install.sh'):
        if sha(source / name) != sha(installed / 'app' / name):
            raise ValueError(f'Generated entry point differs from source: {name}')
    for name in ('LICENSE', 'NOTICE', 'RELEASE_NOTES.md'):
        if sha(workspace / name) != sha(installed / 'app' / name):
            raise ValueError(f'Generated notice differs from source: {name}')
    # Fail before staging if any authoritative runtime file is missing/stale.
    source_manifest, guards = [], {}
    for folder in ("app", "tools", "mods"):
        for path in sorted((source / folder).rglob("*")):
            relative = path.relative_to(source)
            if excluded(relative) or "node_modules" in relative.parts or not path.is_file():
                continue
            target = installed / relative
            if not target.is_file():
                raise ValueError(f"Generated installation differs from source: {relative}")
            pair = {candidate: fingerprint(candidate) for candidate in (path, target)}
            digest = sha(path)
            matches = digest == sha(target)
            unchanged(pair)
            if not matches:
                raise ValueError(f"Generated installation differs from source: {relative}")
            guards.update(pair)
            source_manifest.append({"path": str(relative), "sha256": digest})
    for name in ("compacted.md", "decision-limit.md"):
        if not (installed / "app/prompts/runtime" / name).is_file():
            raise ValueError(f"Missing required runtime prompt: {name}")
    output.mkdir(parents=True, exist_ok=False)
    stage = output / "augment"
    stage.mkdir()
    for folder, base in [("app", installed), ("tools", source), ("mods", source), ("config", source),
                         ("identity", source), ("skills", source)]:
        for path in sorted((base / folder).rglob("*")):
            relative = path.relative_to(base)
            if excluded(relative):
                continue
            if str(relative) == 'app/build-info.json':
                continue  # Never inherit a previous/local build stamp.
            if path.is_symlink():
                raise ValueError(f"Unexpected release symlink: {relative}")
            if path.is_file():
                target = stage / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
    # Rebuild immutable reset seeds from source, never generated owner identity.
    defaults = stage / "app/identity-defaults"
    if defaults.exists(): shutil.rmtree(defaults)
    shutil.copytree(source / "identity", defaults)
    if metadata:
        (stage / 'app/build-info.json').write_text(json.dumps(metadata, indent=2) + '\n')
    unchanged(guards)
    # Ordinary packaging fails before an archive can be promoted. Include actual
    # dependencies, not only source/defaults. Keep the report outside the payload.
    audit = audit_tree(stage, source / 'package-lock.json')
    (output / 'package-content-review.json').write_text(json.dumps(audit, indent=2) + '\n')
    manifest = []
    for path in sorted(stage.rglob("*")):
        if not path.is_file():
            continue
        relative = str(path.relative_to(stage))
        policy = "replace-known-code" if relative.startswith(("app/", "tools/", "mods/")) else "create-only"
        if "/node_modules/" in relative:
            policy = "locked-runtime-dependency"
        manifest.append({"path": relative, "sha256": sha(path), "policy": policy})
    staged_hashes = {entry['path']: entry['sha256'] for entry in manifest}
    for entry in source_manifest:
        if entry['path'] != 'app/build-info.json' and staged_hashes.get(entry['path']) != entry['sha256']:
            raise ValueError('Staged runtime differs from verified source: ' + entry['path'])
    unchanged(guards)
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    # Stock-only update ownership; never derive this inventory from a live install.
    (stage / ".augment-shipped.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (output / "source-manifest.json").write_text(json.dumps(source_manifest, indent=2) + "\n")
    archive = output / "release.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(stage, arcname="augment", filter=public_metadata)
        tar.add(output / "manifest.json", arcname="manifest.json", filter=public_metadata)
    digest = sha(archive)
    (output / "release.sha256").write_text(digest + "  release.tar.gz\n")
    print(json.dumps({"release": str(archive), "sha256": digest, "files": len(manifest),
                      "runtime_source_files": len(source_manifest), "bytes": archive.stat().st_size}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--ledger", type=Path)
    parser.add_argument("--build", type=int)
    args = parser.parse_args()
    build(args.workspace.resolve(), args.output.resolve(), args.ledger, args.build)
