#!/usr/bin/env bash
# Terminal bootstrap; no curl-to-shell, new repositories, or global npm packages.
set -euo pipefail
if [[ ${1:-} == --help ]]; then
  printf '%s\n' 'Augment Linux terminal installer' 'Usage: bash app/install.sh (extracted release), or bash code/install.sh (source)' 'Installs approved prerequisites, configures provider/tools, optionally enables a user service, then starts terminal chat.'
  exit 0
fi
if [[ $# != 0 ]]; then printf 'Unknown installer option. Use --help.\n' >&2; exit 1; fi
if [[ $(uname -s) != Linux ]]; then printf 'This increment supports Linux only.\n' >&2; exit 1; fi
if [[ ! -t 0 || ! -t 1 ]]; then printf 'Installation requires an interactive terminal; piped approvals are not accepted.\n' >&2; exit 1; fi
base=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$base"
if [[ -f cli.ts ]]; then entry=install.ts; else entry=app/install.ts; fi
for file in package.json package-lock.json "$entry"; do
  [[ -f $file ]] || { printf 'Missing %s; extract the complete release.\n' "$file" >&2; exit 1; }
done
missing=()
os_packages=()
node_ok() { command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; }
npm_ok() { command -v npm >/dev/null && npm --version >/dev/null 2>&1; }
if ! node_ok; then missing+=('Node.js >=24 (distribution package nodejs)'); os_packages+=(nodejs); fi
if ! npm_ok; then missing+=('npm (distribution package npm)'); os_packages+=(npm); fi
approve() {
  printf '%s\n' 'I need to install a few dependencies (listed below). Please approve those installations (Y/n)'
  printf '  - %s\n' "$@"
  read -r answer
  case ${answer,,} in ''|y|yes) ;; *) printf 'Installation cancelled; dependencies not installed.\n' >&2; exit 1;; esac
}
verify_runtime() {
  node --input-type=module - "$entry" <<'NODE'
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
const r=createRequire(process.cwd()+'/package.json');
for(const p of Object.keys(r('./package.json').dependencies))JSON.parse(readFileSync('node_modules/'+p+'/package.json','utf8'));
const {findCodex}=await import(pathToFileURL(resolve(dirname(process.argv[2]),'providers/codex-path.ts')).href);
// Verify the bundled native dependency, never probe another account's auth or PATH.
const executable=findCodex({env:{PATH:''}});
if(spawnSync(executable,['--version'],{stdio:'ignore'}).status!==0)throw Error('Bundled Codex cannot execute on this platform.');
NODE
}
# Approve OS and runtime dependencies once. A complete extracted release is offline.
runtime_missing=false
if node_ok; then
  verify_runtime >/dev/null 2>&1 || runtime_missing=true
else runtime_missing=true; fi
if $runtime_missing; then missing+=('Augment locked runtime dependencies (npm ci, includes bundled Codex; no global install)'); fi
if (( ${#missing[@]} )); then
  approve "${missing[@]}"
  if (( ${#os_packages[@]} )); then
    if command -v apt-get >/dev/null && command -v apt-cache >/dev/null; then
      if [[ " ${os_packages[*]} " == *' nodejs '* ]]; then
        candidate=$(apt-cache policy nodejs | while IFS= read -r line; do case $line in *Candidate:*) printf '%s' "${line##*Candidate: }";; esac; done)
        major=${candidate#*:}; major=${major%%.*}
        if [[ ! $major =~ ^[0-9]+$ ]] || (( major < 24 )); then
          printf 'Your apt repositories do not offer Node.js >=24. No OS packages changed. Install Node.js >=24 with npm from https://nodejs.org/en/download then rerun. No third-party repository is added.\n' >&2; exit 1
        fi
      fi
      if (( EUID == 0 )); then apt-get install -y "${os_packages[@]}"; else sudo apt-get install -y "${os_packages[@]}"; fi
    else
      printf 'Automatic OS prerequisites currently support apt repositories offering Node >=24 only. Install Node.js >=24 and npm using your distribution, then rerun.\n' >&2; exit 1
    fi
  fi
  node_ok && npm_ok || { printf 'Prerequisite verification failed: Node >=24 and npm required. Reopen your terminal after updating PATH.\n' >&2; exit 1; }
  if $runtime_missing; then npm ci --omit=dev --no-audit --no-fund || { printf 'Dependency installation failed; see npm diagnostics above.\n' >&2; exit 1; }; fi
fi
node_ok || { printf 'Node >=24 verification failed.\n' >&2; exit 1; }
verify_runtime || { printf 'Runtime dependency verification failed.\n' >&2; exit 1; }
exec node "$entry"
