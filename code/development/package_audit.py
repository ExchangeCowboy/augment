"""Early package-content gate. Findings contain paths/categories, never matched values.

This catches common disclosure classes, not all private information. Contextual
review of source/history, metadata and the exact archive remains mandatory.
"""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
import urllib.request

RULES = {
    'machine-path': re.compile(rb'(?:/home/[A-Za-z0-9_.-]+/|/Users/[A-Za-z0-9_.-]+/|[A-Za-z]:\\Users\\[A-Za-z0-9_.-]+\\)'),
    'private-key': re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
    'token': re.compile(rb'(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-proj-[A-Za-z0-9_-]{30,})'),
}
STATE = {'.env', '.git', '.hermes', '.ssh', 'webui-auth', '__pycache__'}


def upstream_bytes(relative, data, lock, cache):
    """Only exact lock-SRI-verified upstream bytes can explain vendor delimiters."""
    prefix = 'app/node_modules/'
    if not relative.startswith(prefix):
        return False
    package_path = relative[len('app/'):]
    candidates = [key for key in lock['packages'] if package_path.startswith(key + '/')]
    if not candidates:
        return False
    key = max(candidates, key=len)
    entry = lock['packages'][key]
    if key not in cache:
        url, integrity = entry.get('resolved', ''), entry.get('integrity', '')
        if not url.startswith('https://registry.npmjs.org/') or not integrity.startswith('sha512-'):
            return False
        with urllib.request.urlopen(url, timeout=120) as response:
            blob = response.read()
        if base64.b64encode(hashlib.sha512(blob).digest()).decode() != integrity[len('sha512-'):]:
            raise ValueError('Upstream dependency integrity mismatch: ' + key)
        cache[key] = blob
    with tarfile.open(fileobj=io.BytesIO(cache[key]), mode='r:gz') as archive:
        suffix = '/' + package_path[len(key) + 1:]
        matches = [member for member in archive.getmembers()
                   if member.isfile() and '/' in member.name and member.name[member.name.index('/'):] == suffix]
        if len(matches) != 1:
            return False
        stream = archive.extractfile(matches[0])
        return stream is not None and stream.read() == data


def audit_tree(root, lock_path):
    root = Path(root)
    lock = json.loads(Path(lock_path).read_text())
    findings, explained, cache = [], [], {}
    files = 0
    for path in sorted(root.rglob('*')):
        relative = path.relative_to(root).as_posix()
        if path.is_symlink():
            findings.append({'path': relative, 'category': 'symlink'})
            continue
        if not path.is_file():
            continue
        files += 1
        data = path.read_bytes()
        if any(part in STATE for part in path.relative_to(root).parts) or path.suffix in {'.db', '.sqlite', '.sqlite3', '.o'} or relative.startswith(('app/logs/', 'app/runtime/', 'app/temp/', 'private/', 'memory/')):
            findings.append({'path': relative, 'category': 'state-or-local-build-output'})
        if path.suffix == '.node':
            if upstream_bytes(relative, data, lock, cache):
                explained.append({'path': relative, 'category': 'native-addon', 'basis': 'exact-lock-SRI-upstream-bytes'})
            else:
                findings.append({'path': relative, 'category': 'state-or-local-build-output'})
        for category, pattern in RULES.items():
            if not pattern.search(data):
                continue
            # Exact upstream comparison distinguishes published examples/compiler
            # paths from local additions. Local outputs cannot match upstream.
            if upstream_bytes(relative, data, lock, cache):
                explained.append({'path': relative, 'category': category, 'basis': 'exact-lock-SRI-upstream-bytes'})
            else:
                findings.append({'path': relative, 'category': category})
    result = {'schema': 1, 'files': files, 'findings': findings, 'upstream_explanations': explained, 'passed': not findings}
    if findings:
        raise ValueError('Package content gate refused: ' + json.dumps(findings))
    return result


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True, type=Path)
    parser.add_argument('--lock', required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(audit_tree(args.root, args.lock)))
