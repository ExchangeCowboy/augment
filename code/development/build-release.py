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


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def excluded(relative):
    parts = relative.parts
    return (parts[:2] in [("app", "runtime"), ("app", "logs"), ("app", "temp")]
            or parts[:2] == ("config", "webui-auth")
            or any(p in {"__pycache__", ".revisions", "revisions"} for p in parts))


def build(workspace, output):
    source, installed = workspace / "code", workspace / "augment"
    # Fail before staging if any authoritative runtime file is missing/stale.
    source_manifest = []
    for folder in ("app", "tools", "Mods"):
        for path in sorted((source / folder).rglob("*")):
            relative = path.relative_to(source)
            if excluded(relative) or "node_modules" in relative.parts or not path.is_file():
                continue
            target = installed / relative
            if not target.is_file() or sha(path) != sha(target):
                raise ValueError(f"Generated installation differs from source: {relative}")
            source_manifest.append({"path": str(relative), "sha256": sha(path)})
    for name in ("compacted.md", "decision-limit.md", "memory-indexing.md"):
        if not (installed / "app/prompts/runtime" / name).is_file():
            raise ValueError(f"Missing required runtime prompt: {name}")
    output.mkdir(parents=True, exist_ok=False)
    stage = output / "augment"
    stage.mkdir()
    for folder, base in [("app", installed), ("tools", source), ("Mods", source), ("config", source),
                         ("identity", source), ("skills", source)]:
        for path in sorted((base / folder).rglob("*")):
            relative = path.relative_to(base)
            if excluded(relative):
                continue
            if path.is_symlink():
                raise ValueError(f"Unexpected release symlink: {relative}")
            if path.is_file():
                target = stage / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
    (stage / "memory").mkdir()
    shutil.copy2(source / "memory/memory.md", stage / "memory/memory.md")
    manifest = []
    for path in sorted(stage.rglob("*")):
        if not path.is_file():
            continue
        relative = str(path.relative_to(stage))
        policy = "replace-known-code" if relative.startswith(("app/", "tools/", "Mods/")) else "create-only"
        if "/node_modules/" in relative:
            policy = "locked-runtime-dependency"
        manifest.append({"path": relative, "sha256": sha(path), "policy": policy})
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    (output / "source-manifest.json").write_text(json.dumps(source_manifest, indent=2) + "\n")
    archive = output / "release.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(stage, arcname="augment")
        tar.add(output / "manifest.json", arcname="manifest.json")
    digest = sha(archive)
    (output / "release.sha256").write_text(digest + "  release.tar.gz\n")
    print(json.dumps({"release": str(archive), "sha256": digest, "files": len(manifest),
                      "runtime_source_files": len(source_manifest), "bytes": archive.stat().st_size}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    build(args.workspace.resolve(), args.output.resolve())
