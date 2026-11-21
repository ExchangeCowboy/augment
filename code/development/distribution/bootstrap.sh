#!/usr/bin/env bash
# Linux-only, pinned internal release; download this file before executing it.
set -euo pipefail
umask 077
[[ $(uname -s) == Linux ]] || { echo 'Linux is required.' >&2; exit 1; }
[[ -t 0 && -t 1 ]] || { echo 'Use an interactive terminal; download first, do not pipe to bash.' >&2; exit 1; }
[[ $# == 0 ]] || { echo 'No options supported.' >&2; exit 1; }
for tool in curl python3 mktemp; do command -v "$tool" >/dev/null || { echo "Missing prerequisite: $tool (not installed automatically)." >&2; exit 1; }; done
printf '%s\n' 'Augment Linux installer'
printf 'Destination [%s/augment]: ' "$HOME"
IFS= read -r destination
destination=${destination:-$HOME/augment}
# Resolve the parent, not the final component, to reject dangling symlinks too.
destination=$(python3 - "$destination" <<'PY'
import os, sys
p = os.path.abspath(os.path.expanduser(sys.argv[1]))
if os.path.lexists(p):
    sys.exit('Destination already exists; choose a new path. Nothing overwritten.')
parent = os.path.dirname(p)
if not os.path.isdir(parent):
    sys.exit('Destination parent must already exist.')
print(os.path.join(os.path.realpath(parent), os.path.basename(p)))
PY
)
cache="$HOME/.cache/augment-bootstrap"
mkdir -p -- "$cache"
[[ -d $cache && ! -L $cache && -O $cache ]] || { echo 'Unsafe bootstrap cache.' >&2; exit 1; }
chmod 700 -- "$cache"
work=$(mktemp -d "$cache/run.XXXXXXXXXX")
export AUGMENT_INSTALL_WORK="$work"
export AUGMENT_INSTALL_TOKEN="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
cleanup() {
  local code=$?
  trap - EXIT INT TERM
  python3 - "$destination" "$work" "$AUGMENT_INSTALL_TOKEN" <<'CLEANUP'
import hashlib, json, os, pathlib, shutil, stat, sys
root, work = map(pathlib.Path, sys.argv[1:3]); token = sys.argv[3]
record = work / 'ownership.json'
if record.exists():
    owned = json.loads(record.read_text())
    try:
        info = root.lstat()
        if not stat.S_ISDIR(info.st_mode) or [info.st_dev, info.st_ino] != owned['inode']: sys.exit(0)
        marker = root / 'config/installer-complete'
        if marker.is_file() and not marker.is_symlink() and marker.read_text() == 'Augment setup complete v2\n' + token + '\n': sys.exit(0)
        expected = owned['files']
        changes = work / 'changes.json'
        if changes.exists(): expected.update(json.loads(changes.read_text()))
        allowed_dirs = set(owned['directories']) | {'app/logs','app/temp','memory/history','memory/cortex','memory/legacy','workspace'}
        safe = not (work / 'retain').exists()
        for path in root.rglob('*'):
            name = path.relative_to(root).as_posix()
            if path.is_symlink(): safe = False; break
            if path.is_dir():
                if name not in allowed_dirs: safe = False; break
            elif not path.is_file() or name not in expected or hashlib.sha256(path.read_bytes()).hexdigest() != expected[name]:
                safe = False; break
        if safe:
            shutil.rmtree(root)
            print('Incomplete installation removed.')
        else:
            print('Installation stopped. Changed or added files preserved at ' + str(root), file=sys.stderr)
    except FileNotFoundError: pass
CLEANUP
  rm -rf -- "$work"
  exit "$code"
}
installer=''
interrupt() {
  trap - INT TERM
  if [[ -n $installer ]]; then kill -TERM "$installer" 2>/dev/null || true; wait "$installer" 2>/dev/null || true; fi
  exit "$1"
}
trap cleanup EXIT
trap 'interrupt 130' INT
trap 'interrupt 143' TERM
curl --fail --silent --show-error --connect-timeout 10 --max-time 300 --proto '=http' \
  --output "$work/release.tar.gz" \
  'http://downloads.example.test:9007/augment-linux-0.12.0-alpha-917763f2e4be6285.tar.gz'
python3 - "$work/release.tar.gz" "$destination" <<'PY'
import ctypes, hashlib, json, os, pathlib, shutil, sys, tarfile, tempfile
archive, destination = sys.argv[1:]
expected = '917763f2e4be6285f97d68b1948d0d9f7295aae9648eed0a0901e1189b9abe52'
h = hashlib.sha256()
with open(archive, 'rb') as f:
    for chunk in iter(lambda: f.read(1024 * 1024), b''): h.update(chunk)
if h.hexdigest() != expected:
    sys.exit('Archive checksum mismatch; nothing extracted or installed.')
if os.path.lexists(destination):
    sys.exit('Destination already exists; nothing overwritten.')
stage = tempfile.mkdtemp(prefix='.augment-stage-', dir=os.path.dirname(destination))
try:
    with tarfile.open(archive, 'r:gz') as t:
        # The accepted packager includes one outer checksum manifest. It is metadata,
        # not part of the installed application; never extract it beside destination.
        members = [m for m in t.getmembers() if not (m.name == 'manifest.json' and m.isfile())]
        if len(members) > 20000 or sum(m.size for m in members) > 2 * 1024**3:
            raise ValueError('Archive exceeds release bounds')
        seen = set()
        for m in members:
            p = pathlib.PurePosixPath(m.name)
            if (p.is_absolute() or '..' in p.parts or not p.parts or p.parts[0] != 'augment'
                    or not (m.isdir() or m.isfile()) or m.name in seen):
                raise ValueError('Unsafe archive entry')
            seen.add(m.name)
        if 'augment/app/install.sh' not in seen:
            raise ValueError('Release missing native installer')
        # Manual regular-file extraction: no links, devices, owner restoration or tar traversal.
        for m in members:
            target = pathlib.Path(stage).joinpath(*pathlib.PurePosixPath(m.name).parts)
            if m.isdir(): target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with t.extractfile(m) as src, open(target, 'xb') as dst:
                    shutil.copyfileobj(src, dst)
                target.chmod(0o700 if m.mode & 0o111 else 0o600)
    root = pathlib.Path(stage) / 'augment'
    info = root.stat()
    inventory = {'inode':[info.st_dev, info.st_ino], 'files':{}, 'directories':[]}
    for path in root.rglob('*'):
        name = path.relative_to(root).as_posix()
        if path.is_dir(): inventory['directories'].append(name)
        else: inventory['files'][name] = hashlib.sha256(path.read_bytes()).hexdigest()
    pathlib.Path(os.environ['AUGMENT_INSTALL_WORK'], 'ownership.json').write_text(json.dumps(inventory))
    # Linux atomic no-replace rename, unlike mv/os.rename which can overwrite a race winner.
    libc = ctypes.CDLL(None, use_errno=True)
    rename = libc.renameat2
    rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    if rename(-100, os.fsencode(os.path.join(stage, 'augment')), -100, os.fsencode(destination), 1):
        err = ctypes.get_errno()
        raise OSError(err, os.strerror(err))
finally:
    shutil.rmtree(stage)
print('Starting setup.', flush=True)
PY
cd -- "$destination"
# Keep terminal stdin for the supervised child; async bash otherwise uses /dev/null.
unset AUGMENT_DATA_DIR
bash app/install.sh <&0 &
installer=$!
wait "$installer"
