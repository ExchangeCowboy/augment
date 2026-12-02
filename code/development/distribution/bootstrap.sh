#!/usr/bin/env bash
# Linux-only, pinned release; invoked from the public terminal wrapper.
set -euo pipefail
umask 077
[[ $(uname -s) == Linux ]] || { echo 'Linux is required.' >&2; exit 1; }
[[ ${AUGMENT_BOOTSTRAP_WORKER:-} == 1 || ( -t 0 && -t 1 ) ]] || { echo 'Use an interactive terminal; download first, do not pipe to bash.' >&2; exit 1; }
[[ $# == 0 ]] || { echo 'No options supported.' >&2; exit 1; }
for tool in curl python3 mktemp; do command -v "$tool" >/dev/null || { echo "Missing prerequisite: $tool (not installed automatically)." >&2; exit 1; }; done
# Do not make the updater's own supervisors cwd-only target consumers. Preserve
# the absolute downloaded script before leaving the caller's current directory.
bootstrap_source=$(python3 -c 'import os,sys; print(os.path.abspath(sys.argv[1]))' "${BASH_SOURCE[0]}")
cd -- "$HOME"
# Required by access enforcement. Never install packages from a tool invocation.
# Only a valid existing full-account selection skips sandbox prerequisites.
# Fresh/default and malformed settings remain restricted; never select a level here.
linux_requires_sandbox() {
  ! python3 - "$HOME/.augment/config/augment.toml" <<'ACCESS'
import sys, tomllib
try:
    with open(sys.argv[1], 'rb') as f: access = tomllib.load(f).get('access', {})
    valid = (isinstance(access, dict) and type(access.get('level')) is int
             and access['level'] == 5 and not set(access) - {'level', 'paths', 'exclude'}
             and all(isinstance(access.get(k, ''), str) and not any(c in access.get(k, '') for c in '\0\r\n') for k in ('paths', 'exclude')))
except Exception:
    valid = False
sys.exit(0 if valid else 1)
ACCESS
}
linux_missing_packages() {
  linux_packages=()
  if linux_requires_sandbox; then [[ -x /usr/bin/bwrap ]] || linux_packages+=(bubblewrap); fi
  [[ -x /usr/bin/flock ]] || linux_packages+=(util-linux)
}
linux_verify_prerequisites() {
  if linux_requires_sandbox; then
    [[ -x /usr/bin/bwrap ]] || { printf 'Missing bubblewrap (/usr/bin/bwrap). Rerun the Augment installer to install required packages.\n' >&2; return 1; }
    # Probe the mandatory namespace/capability flags, not just the binary/version.
    # Use the distro binary at its packaged path (important for AppArmor policy).
    local diagnostic
    if ! diagnostic=$(/usr/bin/bwrap --die-with-parent --new-session --unshare-all --unshare-user --share-net --disable-userns --cap-drop ALL --ro-bind / / --proc /proc --dev /dev --tmpfs /tmp /bin/sh -c ':' 2>&1); then
      printf 'Bubblewrap sandbox cannot execute: %s\nInstall the current distro bubblewrap package and check its user-namespace/AppArmor policy. Augment will not disable host protections or run commands unsandboxed.\n' "$diagnostic" >&2
      return 1
    fi
  fi
  [[ -x /usr/bin/flock ]] || { printf 'Missing flock (/usr/bin/flock, util-linux). Rerun the Augment installer.\n' >&2; return 1; }
  /usr/bin/flock --shared / /bin/true || { printf 'Linux flock cannot execute; check util-linux and directory-lock permissions.\n' >&2; return 1; }
}
linux_install_prerequisites() {
  # linux_packages is the exact set disclosed before the single installer consent.
  if ((${#linux_packages[@]})); then
    command -v apt-get >/dev/null || { printf 'Required packages: %s. This installer needs apt-get; install these through your distro package manager and retry.\n' "${linux_packages[*]}" >&2; return 1; }
    local -a elevate=()
    if ((EUID != 0)); then
      command -v sudo >/dev/null || { printf 'Installing %s requires administrator privileges (sudo missing). Ask an administrator to install these packages, then rerun the installer.\n' "${linux_packages[*]}" >&2; return 1; }
      elevate=(sudo)
    fi
    "${elevate[@]}" apt-get install -y -- "${linux_packages[@]}" || { printf 'Could not install required packages: %s. Check administrator access and apt package availability, then rerun the installer.\n' "${linux_packages[*]}" >&2; return 1; }
  fi
  linux_verify_prerequisites
}
if [[ ${1:-} == --check && ${BASH_SOURCE[0]} == "$0" ]]; then linux_verify_prerequisites; fi

# Shared presentation contract (also embedded in the bootstrap template).
installer_ui() {
  local operation=${operation:-install}
  printf '\033[38;2;22;156;172mAugment Linux Installer\033[0m\n'
  linux_missing_packages
  if ((${#linux_packages[@]})); then
    printf 'Required system packages to install (administrator access): %s\n' "${linux_packages[*]}"
  fi
  if [[ $operation == update ]]; then
    printf 'Would you like to update the Augment? (Y/n) '
  else
    printf 'Would you like to install the Augment? (Y/n) '
  fi
  local reply
  if ! IFS= read -r reply; then printf '\nInstallation cancelled.\n'; return 0; fi
  case ${reply,,} in ''|y|yes) ;; *) printf 'Installation cancelled.\n'; return 0;; esac
  # Keep sudo's terminal interaction outside the detached progress worker.
  linux_install_prerequisites || return 1
  command -v setsid >/dev/null || { printf 'Missing prerequisite: setsid (util-linux).\n' >&2; return 1; }
  local log child animation code
  log=$(mktemp)
  setsid "$@" >"$log" 2>&1 &
  child=$!
  (
    while :; do
      if [[ $operation == update ]]; then
        status='Preparing Augment update...'
        while IFS= read -r line; do
          case $line in 'Stopping Augment'*|'Updating Augment'*|'Recovered interrupted Augment update'*|'Restarting previously running '*) status=$line;; esac
        done < "$log"
        printf '\r\033[K%s' "$status"; sleep .25; continue
      fi
      printf '\r\033[KInstalling The Augment harness .    '; sleep .25
      printf '\r\033[KInstalling The Augment harness . .  '; sleep .25
      printf '\r\033[KInstalling The Augment harness . . .'; sleep .25
    done
  ) &
  animation=$!
  stop_animation() { kill "$animation" 2>/dev/null || true; wait "$animation" 2>/dev/null || true; printf '\r\033[K'; }
  installer_signal() {
    trap - INT TERM HUP
    stop_animation
    kill -TERM -- "-$child" "$child" 2>/dev/null || true
    # A dependency ignoring TERM must not leave the terminal stuck forever.
    ( sleep 5; kill -KILL -- "-$child" "$child" 2>/dev/null || true ) &
    local reaper=$!
    wait "$child" 2>/dev/null || true
    kill "$reaper" 2>/dev/null || true
    wait "$reaper" 2>/dev/null || true
    cat -- "$log" >&2; rm -f -- "$log"
    printf 'Installation interrupted. Partial installation may remain; inspect ~/.augment before retrying.\n' >&2
    exit "$1"
  }
  trap 'installer_signal 130' INT
  trap 'installer_signal 143' TERM
  trap 'installer_signal 129' HUP
  code=0
  wait "$child" || code=$?
  stop_animation
  trap - INT TERM HUP
  if ((code)); then
    cat -- "$log" >&2
    printf 'Installation/update stopped. Resolve the error above before retrying; do not uninstall to update.\n' >&2
  else
    printf 'Installing The Augment harness . . . Done.\n'
    if [[ $operation == update ]]; then
      while IFS= read -r line; do
        case $line in 'Stopping Augment'*|'Updating Augment'*|'Recovered interrupted Augment update'*|'Restarting previously running '*) printf '%s\n' "$line";; esac
      done < "$log"
      printf '\033[38;2;22;156;172m%s\033[0m\n' 'The Augment is now updated. Configuration and belongings preserved.'
    else
      printf '\033[38;2;22;156;172m%s\033[0m\n' 'The Augment is now installed.'
    fi
  fi
  rm -f -- "$log"
  if ((code == 0)) && [[ $operation == install ]]; then
    # Configuration owns the terminal, outside the detached/logged install worker.
    # A completed harness must survive cancellation or configuration failure.
    env -u AUGMENT_DATA_DIR "$HOME/.local/bin/augment" config <&0 || {
      code=$?
      printf 'The harness remains installed. Run augment config to retry.\n' >&2
    }
  fi
  return "$code"
}

destination="$HOME/.augment"
# Reject path traps and recognize only the native installer's explicit inode record.
operation=$(python3 - "$destination" <<'CHECK'
import json, os, pathlib, stat, sys
p = pathlib.Path(sys.argv[1]); home = p.parent
if home.resolve() != home: sys.exit('Symlink HOME refused.')
if not os.path.lexists(p): print('install'); sys.exit(0)
if p.is_symlink() or not p.is_dir(): sys.exit('Unrecognized destination; nothing overwritten.')
m = p / '.augment-installation.json'
if not m.exists() or not stat.S_ISREG(m.lstat().st_mode): sys.exit('Unrecognized installation; nothing overwritten.')
o = json.loads(m.read_text()); s = p.stat()
if (o.get('version'), o.get('root'), o.get('home'), o.get('dev'), o.get('ino')) != (1, str(p), str(home), s.st_dev, s.st_ino): sys.exit('Installation ownership mismatch; nothing overwritten.')
print('update')
CHECK
)
if [[ ${AUGMENT_BOOTSTRAP_WORKER:-} != 1 ]]; then
  installer_ui env AUGMENT_BOOTSTRAP_WORKER=1 bash "$bootstrap_source"
  exit $?
fi
# Resolve the parent, not the final component, to reject dangling symlinks too.
destination=$(python3 - "$destination" <<'PY'
import os, sys
p = os.path.abspath(os.path.expanduser(sys.argv[1]))
parent = os.path.dirname(p)
if not os.path.isdir(parent):
    sys.exit('Destination parent must already exist.')
print(os.path.join(os.path.realpath(parent), os.path.basename(p)))
PY
)
cache="$HOME/.cache/augment-bootstrap"
[[ ! -L $HOME/.cache ]] || { echo 'Symlink bootstrap cache parent refused.' >&2; exit 1; }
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
        if marker.is_file() and not marker.is_symlink() and marker.read_text() == 'Augment harness installed v1\n' + token + '\n': sys.exit(0)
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
curl --fail --silent --show-error --connect-timeout 10 --max-time 600 --location --proto '=http,https' --proto-redir '=https' \
  --output "$work/release.tar.gz" \
  '@ARCHIVE_URL@'
extract_destination="$destination"
if [[ $operation == update ]]; then extract_destination="$work/candidate"; fi
python3 - "$work/release.tar.gz" "$extract_destination" <<'PY'
import ctypes, hashlib, json, os, pathlib, shutil, sys, tarfile, tempfile
archive, destination = sys.argv[1:]
expected = '@ARCHIVE_SHA256@'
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
PY
if [[ $operation == update ]]; then
  python3 "$work/candidate/app/update.py" "$destination" "$work/candidate" <&0 &
  installer=$!
  wait "$installer"
  exit $?
fi
cd -- "$destination"
# Keep terminal stdin for the supervised child; async bash otherwise uses /dev/null.
unset AUGMENT_DATA_DIR
bash app/install.sh <&0 &
installer=$!
wait "$installer"
