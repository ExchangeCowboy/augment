# Install Augment — Linux terminal alpha

This increment is **Linux-only and terminal-only**. Windows remains a future installer target; its existing scripts are retained, not upgraded or newly verified. There is no graphical installer. The existing native WebUI is unchanged.

## LAN bootstrap

If your administrator provides a LAN bootstrap URL, download it to a private temporary file, then run it with `bash` (do not pipe it to bash). Choose a new destination; existing paths are never overwritten. On failed/cancelled setup the bootstrap removes only its own unchanged/installer-updated fresh installation. Added or externally changed files, replaced destinations and ambiguous service rollback are preserved. Completion is recorded after authentication and service choice, before chat; later chat errors never remove a completed installation. Existing extracted folders are not subject to bootstrap cleanup. SIGKILL/power loss cannot run cleanup.

## Downloaded/extracted runtime

Keep the complete extracted `augment/` folder somewhere writable. Open a terminal there:

```sh
bash app/install.sh
```

The installed home contains `app/`, `identity/`, `config/`, `memory/`, `skills/`, `tools/`, `Mods/`, and `workspace/`. There is **no separate data folder**. Do not delete identity, configuration or memories to retry installation.

The terminal installer:

1. Detects Node.js >=24, npm and missing runtime dependencies. If anything is missing, asks once, using `I need to install a few dependencies (listed below). Please approve those installations (Y/n)`, followed by the actual list. Blank means approve. Declining stops without installing dependencies.
2. Automatically installs OS prerequisites only on apt-based Linux with an already configured Node >=24 package candidate. It adds no external repository and runs no downloaded shell installer. Other distributions, unavailable/old candidates, permission failures, network failures and unsuccessful verification stop with instructions; they are not reported as success. Existing complete packaged dependencies require no network/install approval. Missing runtime dependencies use the included npm lockfile; no new npm package or global package is added.
3. Opens setup directly, without a separate alpha approval step.
4. Offers **Subscription (ChatGPT / Codex)** first, **API key**, then **Local (or LAN) Model**. Subscription uses the bundled Codex dependency and your own ChatGPT login; interactive login is offered if needed. No automatic provider fallback.
5. For HTTP services, asks for the base URL first, then an optional API-key environment variable **name**. Queries `/models` (four-second timeout, bounded response) and lets you choose a discovered model number; exact IDs are retained. If unavailable, asks for the model ID manually. Local/private LAN HTTP works in setup and normal chat: private IPv4/IPv6, single-label hostnames and `.lan`, `.local`, `.home`, `.internal`, `.home.arpa`. Public endpoints use HTTPS, with normal certificate verification. Endpoints must support JSON Schema responses.
6. Offers individual tool switches. New stock installs default dream, clock, web_read, web_search, update_memory, update_soul, run_command and search_history ON, and Cortex/A2A OFF. Other existing tool defaults are unchanged. Only clock is a mod; no bulk tool conversion occurs. Existing modified settings and completed installer choices remain the starting choices on rerun. Web can be deselected. First-run onboarding still needs load_skill, update_soul and complete_onboarding; deselecting these stops setup rather than pretending onboarding can finish.
7. Asks **Run Augment as a service?** with default **Y** (shown as `(Y/n)`). See service semantics below.
8. Starts the existing **terminal chat immediately**, including the existing first-use personal-onboarding skill. `/exit` closes terminal chat. Normal chat may also start the existing WebUI; the installer does not open a browser, replace that UI, or disable it globally. Chat/model connection errors remain visible and produce a nonzero exit status.

Afterward, from the installed root:

```sh
node app/cli.ts chat
node app/cli.ts setup       # existing standalone setup
node app/cli.ts webui       # existing native application, not an installer GUI
node app/cli.ts restart     # restart running Augment user services on this machine
```

No Linux PATH entry is installed. Keep Node >=24 on PATH. Settings take effect on the next launch; existing state is preserved. A complete runtime built on Linux bundles that host's native dependencies, not Windows binaries.

Where an `augment` launcher is already on PATH, use `augment restart`. This restarts running supported Augment user services, including application and connection-forward services. It does not start stopped units or restart external inference servers. Close and reopen interactive terminal/voice sessions separately.

## Optional native Linux service

No service wrapper dependency is used. The installer creates an exclusive, user-owned `augment.service` under `${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/` and never overwrites an existing unit. It pins the actual Node executable, application path and selected data root. It enables the native **WebUI runtime**, not a hidden terminal session; this keeps Augment running without a terminal/browser open. It does not add a cron scheduler or A2A listener.

Selecting Yes authorizes `loginctl enable-linger <current-user>` if necessary. Linger allows the user manager to start at boot and remain after logout; OS/polkit authorization may be required. Missing systemd user manager, unavailable loginctl, disabled WebUI, permission denial, or verification failure stops the installer. Existing units require manual review, not overwrite. Units are read back; enabled/active status is checked. On a handled install failure, only the newly created unit is disabled/removed; an enabled linger setting remains until explicitly disabled. This is not a crash-proof transaction or a health/readiness guarantee for the model.

API-key variables set only in a terminal are not automatically available to systemd. The installer refuses service creation if the configured variable is absent from the user manager. Provision that environment privately, or choose No service; no key is written into the unit. Subscription uses this user's existing Codex login, never another agent's account.

```sh
systemctl --user status augment.service
journalctl --user -u augment.service
systemctl --user disable --now augment.service
# After reviewing other uses, if no longer wanted:
loginctl disable-linger "$USER"
```

The service's own WebUI address/password-file location is in its journal. If service and terminal both try to start the native WebUI, the existing CLI reports the occupied listener and keeps console chat available. No duplicate daemon is silently installed.

## Developer/isolated verification

Authoritative source and npm live in `code/`; the workspace `augment/` is generated. Do not run installation tests over everyday identity or services. The source installer requires an explicit isolated root:

```sh
AUGMENT_DATA_DIR=/absolute/path/to/fresh-stock-root bash code/install.sh
```

For a numbered release, run npm commands from `code/`: `npm test`, `npm run check`, and `AUGMENT_DATA_DIR=<isolated-root> npm run demo`. During development, check only the changed behavior and directly affected parts locally. `npm run install:local` generates the product; release packaging uses `development/build-release.py`. For this increment, generation and extracted-package tests use a separate stock workspace, not the owner's everyday generated installation. No live deployment is implied.

Current contract and release checks: [design/INSTALLER.md](design/INSTALLER.md), [release checklist](design/VERIFICATION.md). Windows execution, actual systemd installation/boot/logout, distribution-package installation and real provider sign-in require separate authorized platform acceptance; offline fixtures and native unit parsing are not substitutes for those claims.
