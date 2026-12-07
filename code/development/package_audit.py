"""Early package-content gate. Findings contain paths/categories, never matched values.

This catches common disclosure classes, not all private information. Contextual
review of source/history, metadata and the exact archive remains mandatory.
"""
import base64
import hashlib
import json
from pathlib import Path
import re
import tarfile
import urllib.request
import tempfile
import sys

RULES = {
    'machine-path': re.compile(rb'(?:/home/[A-Za-z0-9_.-]+/|/Users/[A-Za-z0-9_.-]+/|[A-Za-z]:\\Users\\[A-Za-z0-9_.-]+\\)'),
    'private-key': re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'),
    'token': re.compile(rb'(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-proj-[A-Za-z0-9_-]{30,})'),
}
STATE = {'.env', '.git', '.hermes', '.ssh', 'webui-auth', '__pycache__'}


INDEX_CACHE_BYTES = 32*1024*1024
SPOOL_BYTES = 8*1024*1024


def upstream_bytes(relative, data, lock, cache):
    """Compare against a unique member of an SRI-verified archive; cache indexes only.

    Cache lifetime is one audit invocation. Compressed downloads spill to disk;
    retained member size/digest indexes have a shared conservative memory budget.
    Oversize indexes are not cached and still verify the requested member.
    """
    prefix = 'app/node_modules/'
    if not relative.startswith(prefix):
        return False
    package_path = relative[len('app/'):]
    candidates = [key for key in lock['packages'] if package_path.startswith(key + '/')]
    if not candidates:
        return False
    key = max(candidates, key=len)
    entry = lock['packages'][key]
    url, integrity = entry.get('resolved', ''), entry.get('integrity', '')
    if not url.startswith('https://registry.npmjs.org/') or not integrity.startswith('sha512-'):
        return False
    cache_key = (key, url, integrity)
    suffix = '/' + package_path[len(key) + 1:]
    expected = (len(data), hashlib.sha512(data).digest())
    if cache_key in cache:
        return cache[cache_key][0].get(suffix) == expected
    with tempfile.SpooledTemporaryFile(max_size=SPOOL_BYTES) as blob:
        digest = hashlib.sha512()
        with urllib.request.urlopen(url, timeout=120) as response:
            while chunk := response.read(1024*1024):
                digest.update(chunk);blob.write(chunk)
        if base64.b64encode(digest.digest()).decode() != integrity[len('sha512-'):]:
            raise ValueError('Upstream dependency integrity mismatch: ' + key)
        blob.seek(0)
        index = {}
        cost = sys.getsizeof(index)+sys.getsizeof(cache_key)+sum(sys.getsizeof(part) for part in cache_key)+128
        cacheable = cost <= INDEX_CACHE_BYTES
        requested_count, requested_signature = 0, None
        with tarfile.open(fileobj=blob, mode='r|gz') as archive:
            for member in archive:
                if member.isfile() and '/' in member.name:
                    member_suffix = member.name[member.name.index('/'):]
                    stream = archive.extractfile(member)
                    if stream is not None:
                        member_digest = hashlib.sha512()
                        while chunk := stream.read(1024*1024):member_digest.update(chunk)
                        signature = (member.size, member_digest.digest())
                        stream.close()
                        if member_suffix == suffix:
                            requested_count += 1;requested_signature = signature
                        if cacheable:
                            # A duplicate normalized suffix must never explain local bytes.
                            if member_suffix in index:index[member_suffix] = None
                            else:
                                index[member_suffix] = signature
                                cost += (sys.getsizeof(member_suffix)+sys.getsizeof(signature)+sys.getsizeof(signature[0])+sys.getsizeof(signature[1])+128)
                            if cost > INDEX_CACHE_BYTES:
                                index.clear();cacheable = False
                            else:
                                # Budget the in-progress index together with older retained indexes.
                                while cache and sum(value[1] for value in cache.values())+cost > INDEX_CACHE_BYTES:
                                    cache.pop(next(iter(cache)))
                # Streaming TarFile still retains metadata unless explicitly released.
                archive.members.clear()
        if cacheable:
            while cache and sum(value[1] for value in cache.values())+cost > INDEX_CACHE_BYTES:
                cache.pop(next(iter(cache)))
            cache[cache_key] = (index,cost)
        return requested_count == 1 and requested_signature == expected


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
        categories = (['native-addon'] if path.suffix == '.node' else [])
        categories += [category for category, pattern in RULES.items() if pattern.search(data)]
        # One file comparison serves every finding category; all bytes/rules still scanned.
        upstream = upstream_bytes(relative, data, lock, cache) if categories else False
        for category in categories:
            if upstream:
                explained.append({'path': relative, 'category': category, 'basis': 'exact-lock-SRI-upstream-bytes'})
            else:
                findings.append({'path': relative, 'category': 'state-or-local-build-output' if category == 'native-addon' else category})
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
