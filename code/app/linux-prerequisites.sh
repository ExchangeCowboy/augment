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
