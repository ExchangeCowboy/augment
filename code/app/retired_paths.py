"""Retire named stock Vault interfaces, preserving edits as inert adjacent files.

Encrypted data/configuration never moves. Both updater lanes use this manifest.
"""
import hashlib
import json
from pathlib import Path
import os
import stat
import sys


def retire_stock_paths(root, manifest):
    root = Path(root)
    entries = json.loads(Path(manifest).read_text()).get('retiredFiles', {})
    # Preflight every source and inert destination before the first mutation.
    work = []
    for name, digest in entries.items():
        path = root / name
        if path.is_symlink():
            raise ValueError('Linked retired Vault file refused; original retained.')
        if not path.exists():
            continue
        if not path.is_file():
            raise ValueError('Invalid retired Vault file; original retained.')
        for parent in path.relative_to(root).parents:
            if (root / parent).is_symlink():
                raise ValueError('Linked retired Vault parent refused.')
        content = path.read_bytes()
        inert = path.with_name(path.name + '.pre-retirement')
        edited = hashlib.sha256(content).hexdigest() != digest
        if edited and (inert.exists() or inert.is_symlink()):
            if inert.is_symlink() or not inert.is_file() or inert.read_bytes() != content:
                raise ValueError('Conflicting preserved Vault content; original retained.')
        work.append((path, inert, content, edited))
    for path, inert, content, edited in work:
        if edited and not inert.exists():
            fd = os.open(inert, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, stat.S_IMODE(path.stat().st_mode))
            with os.fdopen(fd, 'wb') as output:
                output.write(content)
                output.flush()
                os.fsync(output.fileno())
        path.unlink()


if __name__ == '__main__':
    try:
        retire_stock_paths(sys.argv[1], sys.argv[2])
    except Exception as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
