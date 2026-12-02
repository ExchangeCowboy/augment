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
