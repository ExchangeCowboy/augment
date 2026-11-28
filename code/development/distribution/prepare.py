#!/usr/bin/env python3
"""Pin an existing package into a two-endpoint download payload; never deploys."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tarfile
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent


def prepare(archive, output, base):
    parsed = urlparse(base)
    if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or (parsed.scheme == 'http' and parsed.path not in ('', '/')):
        raise ValueError('Base must be an HTTPS release directory or an HTTP LAN origin without credentials/query/fragment.')
    if any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:/.-[]' for c in base):
        raise ValueError('Invalid origin characters')
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    # New archives use the persisted identity, not the historical npm label.
    # Legacy input archives retain their old naming compatibility.
    build_info = None
    with tarfile.open(archive) as tar:
        try:
            build_info = json.load(tar.extractfile('augment/app/build-info.json'))
        except KeyError:
            pass
    if build_info:
        number = build_info['build']
        marketing, stage = build_info['marketingVersion'], build_info.get('stage', '')
        if not isinstance(number, int) or isinstance(number, bool) or number < 1 or not isinstance(marketing, str) or not marketing.isalnum() or not isinstance(stage, str) or (stage and not stage.isalnum()):
            raise ValueError('Invalid archive build identity')
        label = marketing + ('-' + stage.lower() if stage else '')
        name = f'augment-linux-{label}-build-{number}-{digest[:16]}.tar.gz'
    else:
        name = f'augment-linux-0.12.0-alpha-{digest[:16]}.tar.gz'
    output.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(archive, output / name)
    script = (HERE / 'bootstrap.sh').read_text().replace('@ARCHIVE_URL@', base.rstrip('/') + '/' + name).replace('@ARCHIVE_SHA256@', digest)
    (output / 'bootstrap.sh').write_text(script)
    server = (HERE / 'serve.py').read_text()
    old = next(line for line in server.splitlines() if line.startswith('ARCHIVE = '))
    (output / 'serve.py').write_text(server.replace(old, f'ARCHIVE = {name!r}'))
    info = {'archive': name, 'sha256': digest, 'origin': base.rstrip('/')}
    if build_info:
        info['buildIdentity'] = build_info
    (output / 'payload.json').write_text(json.dumps(info, indent=2) + '\n')
    print(json.dumps(info))
    return info


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--archive', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--base-url', required=True)
    args = p.parse_args()
    prepare(args.archive.resolve(), args.output.resolve(), args.base_url)
