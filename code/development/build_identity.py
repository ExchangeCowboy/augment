"""Explicit, local build reservations. No automatic counter increments during packaging."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess

FOLDERS = ('app', 'tools', 'mods', 'config', 'identity', 'skills')
TOP = ('package.json', 'package-lock.json', 'INSTALLATION.md', 'augment.cmd', 'start.ps1',
       'install.cmd', 'install.ps1', 'install-command.ps1', 'install.sh', 'installation.toml')
PACKAGING = ('development/build_identity.py', 'development/build-release.py',
             'development/install-local.ts', 'development/distribution/prepare.py',
             'development/distribution/bootstrap.sh', 'development/distribution/serve.py',
             'development/package_audit.py', 'development/distribution/promote.py')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inputs(workspace):
    paths = [workspace / 'code' / p for p in (*TOP, *PACKAGING)]
    paths += [workspace / p for p in ('LICENSE', 'NOTICE', 'RELEASE_NOTES.md')]
    for folder in FOLDERS:
        for p in (workspace / 'code' / folder).rglob('*'):
            rel = p.relative_to(workspace / 'code')
            if (p.name == '.shipped-guides.json' or 'node_modules' in rel.parts or any(x in rel.parts for x in ('__pycache__', '.revisions', 'revisions'))
                    or rel.parts[:2] in (('app', 'runtime'), ('app', 'logs'), ('app', 'temp'), ('config', 'webui-auth'))
                    or str(rel) in ('app/build-info.json', 'config/custom-api.key')):
                continue
            if p.is_file():
                paths.append(p)
    result = []
    for p in sorted(paths):
        if p.is_symlink():
            raise ValueError(f'Symlink is not a build source input: {p.relative_to(workspace)}')
        result.append({'path': p.relative_to(workspace).as_posix(), 'sha256': sha(p)})
    digest = hashlib.sha256(json.dumps(result, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    return result, digest


def read_ledger(path):
    data = json.loads(path.read_text()) if path.exists() else {'schema': 1, 'builds': []}
    if data.get('schema') != 1:
        raise ValueError('Unsupported ledger')
    rows = data['builds']
    if [r['build'] for r in rows] != list(range(1, len(rows) + 1)) or len({r['sourceInputsSha256'] for r in rows}) != len(rows):
        raise ValueError('Ledger is not a unique increasing sequence')
    return data


def reserve(workspace, ledger, number):
    # Lock one maintained ledger. Separate clones must reconcile this ledger before reserving.
    ledger.parent.mkdir(parents=True, exist_ok=True)
    with ledger.with_suffix('.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        files, digest = inputs(workspace)
        commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=workspace, text=True).strip()
        # Exact committed input bytes (also catches untracked additions); no self-reference.
        for item in files:
            committed = subprocess.check_output(['git', 'show', f'{commit}:{item["path"]}'], cwd=workspace)
            if hashlib.sha256(committed).hexdigest() != item['sha256']:
                raise ValueError(f'Commit source inputs before reserving: {item["path"]}')
        tracked = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', commit], cwd=workspace, text=True).splitlines()
        selected = {x['path'] for x in files}
        for name in tracked:
            if name.startswith(tuple('code/' + p + '/' for p in FOLDERS)) and '/node_modules/' not in name and name not in selected:
                raise ValueError(f'Committed source input absent from workspace: {name}')
        data = read_ledger(ledger)
        # The sole owner-authorized initial label correction retains its old digest.
        # It is historical, not another allocatable payload or an amendment API.
        superseded = data.get('supersededInitialBranding')
        if superseded and superseded['sourceInputsSha256'] == digest:
            raise ValueError('Superseded initial branding cannot be reserved again')
        existing = next((r for r in data['builds'] if r['sourceInputsSha256'] == digest), None)
        if existing:
            if existing['build'] != number:
                raise ValueError('Same code payload already has a build; reuse its existing ID')
            return existing
        if number != len(data['builds']) + 1:
            raise ValueError('New code requires exactly the next unused global build ID')
        policy = json.loads((workspace / 'code/app/version-policy.json').read_text())
        row = dict(schema=1, build=number, **policy, sourceCommit=commit, sourceInputsSha256=digest)
        data['builds'].append(row)
        temporary = ledger.with_suffix('.new')
        temporary.write_text(json.dumps(data, indent=2) + '\n')
        os.replace(temporary, ledger)
        return row


def identity(workspace, ledger, number):
    data = read_ledger(ledger)
    row = next((r for r in data['builds'] if r['build'] == number), None)
    if not row or row['sourceInputsSha256'] != inputs(workspace)[1]:
        raise ValueError('Build reservation missing or source inputs changed; reserve a new build for changed code')
    return row


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--workspace', type=Path, default=Path(__file__).resolve().parents[2])
    p.add_argument('--ledger', type=Path, required=True)
    p.add_argument('--build', type=int, required=True)
    p.add_argument('--reserve', action='store_true')
    args = p.parse_args()
    print(json.dumps((reserve if args.reserve else identity)(args.workspace.resolve(), args.ledger.resolve(), args.build), indent=2))
