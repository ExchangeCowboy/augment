"""Narrow stock-only upgrade; callers own staging and final compare-before-write."""
import hashlib
import re

OLD = '3b8628015dcf811c0aed1b015fff97ed5a625190cb9114baeda2ecd43aeade08'
APPROVED = '275693747745ca4a15de24c2edcbb8f7b0fc367a8dc3d2dcae7d96c8005ecfc8'
TOKEN = re.compile(rb'<!-- augment:(name|access|clock):(start|end) -->')


def migrate_identity(before, incoming):
    if hashlib.sha256(incoming).hexdigest() != APPROVED:
        return before  # This migration never adopts an unrecognized replacement.
    blocks = []
    pieces = []
    seen = set()
    opened = None
    cursor = 0
    for match in TOKEN.finditer(before):
        name, edge = match.groups()
        if edge == b'start':
            if opened is not None or name in seen:
                raise ValueError('Malformed managed identity blocks; identity unchanged.')
            opened = (name, match.start())
            seen.add(name)
            pieces.append(before[cursor:match.start()])
        else:
            if opened is None or opened[0] != name:
                raise ValueError('Malformed managed identity blocks; identity unchanged.')
            blocks.append(before[opened[1]:match.end()])
            cursor = match.end()
            opened = None
    if opened is not None:
        raise ValueError('Malformed managed identity blocks; identity unchanged.')
    pieces.append(before[cursor:])
    base = b''.join(pieces)
    if hashlib.sha256(base.strip()).hexdigest() != OLD:
        return before
    return incoming + (b'\n' + b'\n\n'.join(blocks) + b'\n' if blocks else b'')
