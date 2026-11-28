#!/usr/bin/env bash
# Harness/dependencies only. Required distro packages use the single installer consent.
set -euo pipefail
if [[ ${1:-} == --help ]]; then
  printf '%s\n' 'Augment Linux harness installer' 'Usage: bash app/install.sh (extracted release)' 'Installs runtime dependencies and the augment PATH launcher. Setup is separate.'
  exit 0
fi
[[ $# == 0 ]] || { printf 'Unknown installer option.\n' >&2; exit 1; }
[[ $(uname -s) == Linux ]] || { printf 'Linux is required.\n' >&2; exit 1; }
base=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$base"
[[ -f cli.ts && -f package.json && -f package-lock.json && ! -d ../development ]] || { printf 'Extract the complete release and run bash app/install.sh.\n' >&2; exit 1; }
# Bootstrap already owns consent/progress. Standalone extracted installs use the same UI.
source "$base/linux-prerequisites.sh"
if [[ ${AUGMENT_PREPARE_ONLY:-} != 1 && ${AUGMENT_INSTALL_WORKER:-} != 1 && -z ${AUGMENT_INSTALL_WORK:-} ]]; then
  source "$base/install-ui.sh"
  if [[ -e $HOME/.augment || -L $HOME/.augment ]]; then
    printf 'Destination already exists: ~/.augment. Run augment uninstall explicitly first; nothing overwritten.\n' >&2
    exit 1
  fi
  installer_ui env AUGMENT_INSTALL_WORKER=1 bash "$base/install.sh"
  exit $?
fi
linux_verify_prerequisites || exit 1
if [[ ${AUGMENT_PREPARE_ONLY:-} != 1 && -z ${AUGMENT_INSTALL_WORK:-} ]]; then
  # Copy the extracted product, publishing without replacement. Never install in place.
  python3 - "$base/.." "$HOME/.augment" <<'COPY'
import ctypes, os, shutil, sys, tempfile
source, target = map(os.path.abspath, sys.argv[1:])
if os.path.lexists(target): sys.exit('Destination already exists; run augment uninstall explicitly first. Nothing overwritten.')
stage = tempfile.mkdtemp(prefix='.augment-stage-', dir=os.path.dirname(target))
try:
    shutil.copytree(source, stage + '/product', symlinks=True)
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(-100, os.fsencode(stage + '/product'), -100, os.fsencode(target), 1):
        e = ctypes.get_errno(); raise OSError(e, os.strerror(e))
finally:
    shutil.rmtree(stage)
COPY
  base=$(cd -- "$HOME/.augment/app" && pwd)
  cd -- "$base"
fi
if [[ ${AUGMENT_PREPARE_ONLY:-} != 1 ]]; then
  [[ $(cd -- "$base/.." && pwd) == $(cd -- "$HOME" && pwd)/.augment ]] || { printf 'Installation destination must be ~/.augment.\n' >&2; exit 1; }
  [[ ! -e ../.augment-installation.json && ! -L ../.augment-installation.json ]] || { printf 'Already installed; use the download bootstrap to update.\n' >&2; exit 1; }
fi
node_ok() { command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; }
# Prefer our private runtime when already present; shared Node installations are never changed.
if [[ -x node-runtime/bin/node ]]; then export PATH="$base/node-runtime/bin:$PATH"; fi
if ! node_ok || ! command -v npm >/dev/null || ! npm --version >/dev/null 2>&1; then
  for tool in curl tar python3; do command -v "$tool" >/dev/null || { printf 'Missing prerequisite: %s\n' "$tool" >&2; exit 1; }; done
  case $(uname -m) in
    x86_64) arch=x64; digest=061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2;;
    aarch64|arm64) arch=arm64; digest=261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8;;
    *) printf 'Private Node runtime supports Linux x64/arm64 only. Install Node >=24 and npm, then retry.\n' >&2; exit 1;;
  esac
  [[ ! -e node-runtime && ! -L node-runtime ]] || { printf 'Existing private runtime is broken; refusing to overwrite it.\n' >&2; exit 1; }
  work=$(mktemp -d "$base/.node-download.XXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  printf 'Installing private Node.js v24.22.3 and npm (shared system packages unchanged).\n'
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 300 \
    --output "$work/node.tar.gz" "https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-$arch.tar.gz"
  python3 - "$work/node.tar.gz" "$digest" <<'PY'
import hashlib, pathlib, sys
if hashlib.sha256(pathlib.Path(sys.argv[1]).read_bytes()).hexdigest() != sys.argv[2]:
    sys.exit('Node archive checksum mismatch.')
PY
  mkdir "$work/runtime"
  tar -xzf "$work/node.tar.gz" --strip-components=1 -C "$work/runtime"
  mv -T -- "$work/runtime" node-runtime
  rm -rf -- "$work"
  trap - EXIT
  export PATH="$base/node-runtime/bin:$PATH"
fi
verify_runtime() {
  node --input-type=module - <<'NODE'
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
for(const p of Object.keys(JSON.parse(readFileSync('package.json','utf8')).dependencies))JSON.parse(readFileSync('node_modules/'+p+'/package.json','utf8'));
const {findCodex}=await import('./providers/codex-path.ts');
if(spawnSync(findCodex({env:{PATH:''}}),['--version'],{stdio:'ignore'}).status!==0)throw Error('Bundled Codex cannot execute on this platform.');
NODE
}
if ! verify_runtime >/dev/null 2>&1; then
  printf 'Installing locked harness dependencies. No providers, tools or features are configured.\n'
  npm ci --omit=dev --no-audit --no-fund
fi
node_ok && verify_runtime || { printf 'Runtime verification failed.\n' >&2; exit 1; }
if [[ ${AUGMENT_PREPARE_ONLY:-} == 1 ]]; then
  exec node cli.ts --help
fi
exec node install.ts
