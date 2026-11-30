#!/usr/bin/env python3
"""Promote the exact accepted package, never rebuild it during publication.

Review JSON is local evidence, not a release asset. Required fields:
archiveSha256, build, selectedChecks [{name, passed, evidence}], reusedEvidence
[list], privacyReviewed (true), notes (public Markdown). Credentials use the
standard GITHUB_TOKEN environment variable only in the publishing process.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import tarfile
import urllib.request
import urllib.error
from urllib.parse import quote
from prepare import prepare

REPOSITORY = 'ExchangeCowboy/augment'


def accepted(archive, review):
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if review.get('archiveSha256') != digest:
        raise ValueError('Review does not bind these exact archive bytes')
    with tarfile.open(archive) as package:
        for member in package.getmembers():
            if member.name.startswith('/') or '..' in Path(member.name).parts or not (member.isfile() or member.isdir()):
                raise ValueError('Unsafe package member')
            if member.uid != 0 or member.gid != 0 or member.uname or member.gname:
                raise ValueError('Package contains build-account metadata')
        stamp = json.load(package.extractfile('augment/app/build-info.json'))
        manifest = json.load(package.extractfile('manifest.json'))
        names = set()
        for row in manifest:
            name = 'augment/' + row['path']
            if name in names or not name.startswith('augment/') or '..' in Path(name).parts:
                raise ValueError('Invalid/duplicate manifest path')
            names.add(name)
            member = package.getmember(name)
            if not member.isfile() or hashlib.sha256(package.extractfile(member).read()).hexdigest() != row['sha256']:
                raise ValueError('Package manifest mismatch: ' + row['path'])
        actual = {m.name for m in package.getmembers() if m.isfile()}
        if actual != names | {'manifest.json', 'augment/.augment-shipped.json'}:
            raise ValueError('Package has unreviewed or missing files')
        if json.load(package.extractfile('augment/.augment-shipped.json')) != manifest:
            raise ValueError('Shipped inventory mismatch')
    checks = review.get('selectedChecks', [])
    if review.get('build') != stamp['build'] or not checks or not all(c.get('name') and c.get('passed') is True and c.get('evidence') for c in checks):
        raise ValueError('Affected test selection must have passing execution evidence')
    if review.get('privacyReviewed') is not True or not isinstance(review.get('reusedEvidence'), list) or not review.get('notes', '').strip():
        raise ValueError('Contextual privacy clearance, reuse review and public patch notes required')
    return stamp


def api(path, token, method='GET', data=None, raw=False):
    body = data if raw else (json.dumps(data).encode() if data is not None else None)
    url = path if path.startswith('https://') else 'https://api.github.com/repos/' + REPOSITORY + path
    request = urllib.request.Request(url, data=body, method=method, headers={
        'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/octet-stream' if raw else 'application/json',
        'User-Agent': 'augment-release-promotion'})
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.load(response)


def publish(payload, review, commit, token):
    info = json.loads((payload / 'payload.json').read_text())
    tag = 'v1-build-' + str(info['buildIdentity']['build'])
    user = urllib.request.Request('https://api.github.com/user', headers={'Authorization': 'Bearer ' + token})
    with urllib.request.urlopen(user, timeout=30) as response:
        identity = json.load(response)
    repository = api('', token)
    if identity['login'] != 'ExchangeCowboy' or not repository.get('permissions', {}).get('push'):
        raise ValueError('Unexpected publishing principal or missing repository permission')
    head = api('/commits/' + quote(commit, safe=''), token)
    if head['sha'] != commit or len(commit) != 40:
        raise ValueError('Publication requires an exact existing source commit')
    expected_origin = 'https://github.com/' + REPOSITORY + '/releases/download/' + tag
    if info['origin'] != expected_origin:
        raise ValueError('Payload origin does not match the intended release')
    try:
        release = api('/releases/tags/' + tag, token)
    except urllib.error.HTTPError as error:
        if error.code != 404:
            raise
        release = api('/releases', token, 'POST', {'tag_name': tag, 'target_commitish': commit,
            'name': 'Augment v1 · Build ' + str(info['buildIdentity']['build']),
            'body': review['notes'], 'draft': True, 'prerelease': True, 'generate_release_notes': False})
    # Never overwrite an existing release or silently bless different bytes/notes.
    existing_tag = api('/git/ref/tags/' + tag, token) if not release['draft'] else None
    if existing_tag and existing_tag['object']['sha'] != commit:
        raise ValueError('Existing release tag differs from accepted commit')
    if release['target_commitish'] != commit and release['draft']:
        raise ValueError('Existing draft targets a different commit')
    if release['body'] != review['notes'] or release['prerelease'] is not True:
        raise ValueError('Existing release differs; reconcile rather than overwrite')
    assets = {asset['name']: asset for asset in api('/releases/' + str(release['id']) + '/assets', token)}
    for name in (info['archive'], 'bootstrap.sh', 'SHA256SUMS'):
        data = (payload / name).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if name not in assets:
            asset = api(release['upload_url'].split('{')[0] + '?name=' + quote(name), token, 'POST', data, raw=True)
        else:
            asset = assets[name]
        if asset['size'] != len(data) or asset.get('digest') != 'sha256:' + digest:
            raise ValueError('Remote asset mismatch: ' + name)
    if release['draft']:
        release = api('/releases/' + str(release['id']), token, 'PATCH', {'draft': False, 'prerelease': True, 'make_latest': 'false'})
    verified = api('/releases/tags/' + tag, token)
    tag_ref = api('/git/ref/tags/' + tag, token)
    if verified['draft'] or tag_ref['object']['sha'] != commit:
        raise ValueError('Published release/tag readback mismatch')
    # Anonymous full readback confirms consumers receive the tested bytes.
    for name in (info['archive'], 'bootstrap.sh', 'SHA256SUMS'):
        with urllib.request.urlopen(expected_origin + '/' + name, timeout=180) as response:
            downloaded = hashlib.sha256(response.read()).hexdigest()
        if downloaded != hashlib.sha256((payload / name).read_bytes()).hexdigest():
            raise ValueError('Anonymous downloaded asset mismatch: ' + name)
    return {'url': verified['html_url'], 'tag': tag, 'commit': commit, 'archiveSha256': info['sha256'], 'anonymousReadback': True}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--archive', required=True, type=Path)
    p.add_argument('--review', required=True, type=Path)
    p.add_argument('--output', required=True, type=Path)
    p.add_argument('--base-url', required=True)
    p.add_argument('--publish', action='store_true')
    p.add_argument('--commit')
    args = p.parse_args()
    review = json.loads(args.review.read_text())
    accepted(args.archive, review)
    info = prepare(args.archive, args.output, args.base_url)
    names = (info['archive'], 'bootstrap.sh')
    (args.output / 'SHA256SUMS').write_text(''.join(hashlib.sha256((args.output / n).read_bytes()).hexdigest() + '  ' + n + '\n' for n in names))
    if args.publish:
        if not args.commit or not os.environ.get('GITHUB_TOKEN'):
            raise ValueError('--commit and GITHUB_TOKEN required for publication')
        print(json.dumps(publish(args.output, review, args.commit, os.environ['GITHUB_TOKEN'])))


if __name__ == '__main__':
    main()
