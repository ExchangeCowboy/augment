#!/usr/bin/env bash
# Public entry point; the pinned native bootstrap owns installation and updating.
augment_install() (
  set -euo pipefail
  umask 077
  [[ $# == 0 ]] || { printf 'No options supported.\n' >&2; exit 1; }
  [[ $(uname -s) == Linux ]] || { printf 'Linux is required.\n' >&2; exit 1; }
  command -v curl >/dev/null || { printf 'Missing prerequisite: curl.\n' >&2; exit 1; }
  exec 3<>/dev/tty || { printf 'Run this command in an interactive terminal.\n' >&2; exit 1; }
  directory=$(mktemp -d) || exit 1
  trap 'rm -rf -- "$directory"' EXIT
  if ! curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 60 \
    'https://github.com/ExchangeCowboy/augment/releases/download/v1-build-61/bootstrap.sh' -o "$directory/bootstrap.sh"; then
    printf 'Bootstrap download failed; nothing installed.\n' >&2; exit 1
  fi
  [[ -s $directory/bootstrap.sh ]] || { printf 'Empty bootstrap; nothing installed.\n' >&2; exit 1; }
  bash -n "$directory/bootstrap.sh" || { printf 'Invalid bootstrap; nothing installed.\n' >&2; exit 1; }
  bash "$directory/bootstrap.sh" <&3
)
augment_install "$@"
