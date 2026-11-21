# Install and run Augment

## Linux terminal installer (alpha)

From the complete extracted `augment/` root run `bash app/install.sh`. Keep the
folder in place. Node.js >=24 and npm are required. Missing dependencies are listed
under this single approval prompt:

> I need to install a few dependencies (listed below). Please approve those installations (Y/n)

Blank approves; No stops. Automatic OS dependency installation supports apt with
an already configured Node>=24 candidate only, without adding repositories.
Otherwise install Node>=24 and npm from your distribution or nodejs.org and retry.
Missing runtime packages use `npm ci --omit=dev --no-audit --no-fund`; a complete
packaged runtime needs no download. Failures stop visibly, not as success.

The installer is terminal-only, Linux-only this increment. Existing Windows files
are retained but not upgraded/tested by this work. No graphical wizard is added.

Choose Subscription (ChatGPT / Codex), API key, or Local (or LAN) Model directly.
Subscription uses the bundled Codex dependency and your own login; interactive
login is offered when needed. For HTTP models enter the base URL first, then an
optional API-key environment variable name (not its value). Setup queries `/models`
with a four-second timeout and bounded response, then offers model numbers. Exact
IDs are preserved. If unavailable, enter the model ID manually. Local/private LAN
HTTP is supported in both setup and chat: private IPv4/IPv6, single-label names,
`.lan`, `.local`, `.home`, `.internal`, `.home.arpa`. Public endpoints use HTTPS;
normal TLS certificate checks remain enabled. Models must support JSON Schema.

The downloaded LAN bootstrap refuses existing paths. Failed or cancelled setup
removes its own fresh installation, unless another writer added/changed files or
replaced the destination. Completion is recorded after login/service setup and
before chat, so a later chat error keeps the installation. Already-extracted
folders are preserved on failure. SIGKILL/power loss cannot run cleanup.

Tools are individually selectable. Fresh stock defaults ON: dream, clock,
web_read, web_search, update_memory, update_soul, run_command, search_history;
Cortex and A2A default OFF. Unlisted defaults are unchanged. Existing modified
settings are retained as starting choices on rerun. Web can be deselected. The
existing onboarding needs load_skill, update_soul and complete_onboarding; turning
those off before onboarding completes stops setup. Only clock is currently a mod.

**Run Augment as a service?** defaults Y. This uses a native systemd user unit plus
`loginctl enable-linger` for boot/logout persistence, not a wrapper. OS permission
may be needed. The native WebUI runtime runs in the background independently of
terminal/browser; this does not implement cron or start A2A. The installer never
overwrites an existing unit, pins paths, reads it back, and verifies enabled/active.
API-key variables must already be present in the user service manager; terminal
variables are not silently copied into units. Unavailable managers/permissions or
failed verification stop installation. A disabled WebUI also rejects service setup. On handled failure the newly created unit
is disabled/removed; enabled linger remains until explicitly disabled.

```sh
systemctl --user status augment.service
journalctl --user -u augment.service
systemctl --user disable --now augment.service
# Review other uses before disabling linger:
loginctl disable-linger "$USER"
```

Setup finishes directly in existing terminal chat and first-use personal onboarding.
Use `/exit` to leave. Existing WebUI behavior is unchanged; no browser is opened by
the installer. A running service may own the WebUI listener; console chat still works.
This release's service/platform verification limits are recorded in the development
installer report, not implied by generation or offline acceptance.

## Later launches and belongings

```sh
node app/cli.ts chat
node app/cli.ts setup
node app/cli.ts webui
```

No Linux PATH registration occurs. Settings live in config/augment.toml and
config/<tool>.toml; they apply on restart. Identity is under identity/, memories
and transcripts under memory/, skills under skills/, working files under workspace/.
App logs/temp are app/logs and app/temp. There is no separate data/ tree. Each
launch starts a new conversation. Never delete belongings to retry an install.
AUGMENT_DATA_DIR explicitly selects an isolated/test root; it is not required for
normal extracted installations. The source installer requires this override.

## Explicit A2A and Backchatter

`augment serve` (or `node app/cli.ts serve`) starts the separately commissioned
loopback A2A listener; inbound defaults off. Configure approved peers and protected
environment references, not tokens in TOML. Remote communication needs approved
TLS or encrypted forwarding. The installer neither commissions nor enables A2A.
`augment backchatter` is a read-only, model-free local view. Peer work uses its own
task context and cooperative admission; that is not an OS sandbox.
