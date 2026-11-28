# Linux installer and terminal configuration contract

Installation completes the harness and PATH launcher, then runs the separate
`augment config` command on the original terminal. The installer performs this automatic
handoff; config never enters chat and its failure/cancellation retains the install.

The heading is `Augment Linux Installer` in ANSI truecolor Augment Blue (#169CAC).
Fresh installs ask `Would you like to install the Augment? (Y/n)`. The downloaded
bootstrap recognizes the native installation ownership record at `~/.augment`
and instead asks `Would you like to update the Augment? (Y/n)`. Blank means Yes;
No/other input/EOF cancels safely. Unrecognized roots, mismatched ownership and
symlink/path traps are refused, not adopted. Never uninstall to update.
Standalone extracted `app/install.sh` remains fresh-install only; use the downloaded
bootstrap for updates.

During installation, `Installing The Augment harness . . .` animates one through
three dots; routine dependency/download output is hidden. Actionable failures
are displayed, and failure/signals terminate the animation. The final status is
exactly `Installing The Augment harness . . . Done.`. Completion in Augment Blue:

> The Augment is now installed.

The outer interactive UI invokes `~/.local/bin/augment config`, not the detached
install worker or the legacy setup editor, on fresh installation only. An update
never invokes configuration, provider login, onboarding or chat.

## Downloaded bootstrap updates

The single update consent includes gracefully closing this installation's supported
terminal chats and stopping its recorded native `augment.service`. The updater
checks UID, root/launcher ownership, process start times, command/cwd/open-file
consumers, cooperative shutdown receipts and exact service fragment/hash/ExecStart
metadata. It uses the owning unit rather than killing a respawning service.
A temporary, read-back-verified runtime drop-in disables forced killing and signals
only the supervisor; child tools drain under the normal CLI. The current turn
finishes and saves its transcript before the process exits. It does not replay
unfinished work, reopen terminals, change enablement or start previously stopped
services. Previously running native services are restored after success or handled
preparation/readback rollback failures. Status shows stopping/updating/restarting;
closed chat terminals tell the owner to reopen them afterward.

A bare interactive system shell merely sitting inside the installation is not an
Augment consumer and is never signalled. The bootstrap moves its own workers to
HOME before scanning. Shell scripts/active commands, editors, database handles
and any process holding an installation file still require normal closure; a
refusal identifies shell/open-file references without recommending a kill.
After an update, use `cd "$HOME"` or re-enter `~/.augment/config` in a shell that
was inside the exchanged old directory. Download the bootstrap outside `.augment`;
a script file held open inside the target remains a genuine consumer.

The wait is bounded at 60 seconds. Unknown consumers, other UIDs, unverified
service ownership and old chat processes without cooperative shutdown support
fail safely without forced killing. An old idle native daemon can close through
its existing shutdown path; an old busy daemon/chat must be closed normally once
before receiving this support. Unknown commissioned units are not adopted merely
because their names contain Augment. External inference/tunnels are untouched.
If a service cannot drain, the original installation stays in place and the
no-force-kill override is retained with an explicit attention diagnostic; it must
finish draining before restoration/retry. This is safer than killing a tool or
claiming that an unfinished service has been restored.

An admission record outside the exchanged root blocks new supported CLI launches
while updating. Process and content-snapshot checks immediately before exchange
also detect older/uncooperative launches. These are cooperative same-account alpha
checks, not a hostile-account sandbox or a kernel-wide launch lock.

The updater stages a full copy in a private sibling directory, validates the
incoming stock hashes, replaces shipped app/tool/mod code and the complete locked
dependency set, then verifies dependencies and model-free CLI startup. Identity,
config/settings/auth/secrets, skills, memory/history/databases and sidecars,
workspace, app/runtime, app/temp, logs and custom mod/tool paths are retained.
New defaults are added only at missing paths; existing owner defaults are not
rewritten or merged. Locked node_modules are app-owned dependencies, not an owner
data directory. Unknown legacy files remain when an older native installation has
no shipped inventory; later updates remove obsolete inventory-owned code. A
stock-only `.augment-shipped.json` records shipped ownership, never owner contents.
Snapshots detect owner writes during preparation and refuse without losing them.

Cutover is one Linux renameat2 exchange, not a half-overlaid live tree. The staged
ownership record carries the new root inode, while launcher/PATH/service records
remain exact. Model-free installed launcher readback must succeed before the old
copy is removed. Handled dependency/extraction/copy/cutover/readback errors leave
the old root or exchange it back. Handled signals during cutover roll back; a
rollback I/O failure retains both complete copies and prints their paths.

SIGKILL/power loss cannot run cleanup. Before exchange, the old installation is
live; after exchange, the complete new installation is live with its matching
ownership record. A leftover `~/.augment-update-*/product` is the other complete
copy, not an automatically replayed journal. Inspect ownership/version and keep
both copies until choosing recovery; never blindly move a backup over live data.
The installer does not claim power-loss durability/fsync guarantees or a global
runtime launch lock. Staging requires disk space for a full installation copy plus
the download/extracted release. This is Linux local-filesystem behavior only.

The shipped `[provider]` table has no active settings: absence/empty is the durable
unconfigured state. Normal `augment`/`augment chat` exits 0 with configuration
guidance before provider initialization or any WebUI activity. A one-launch
`--model` is not provider selection. Retain existing explicit providers (including
Codex authentication and legacy model-only Codex settings); never infer configuration
from presence/absence of login credentials. Help/demo/uninstall/restart/setup remain
model-free. Terminal chat does not load WebUI; only explicit `augment webui` may
start that listener. The separate config command does not alias legacy setup.

- `code/install.sh` is packaged as `app/install.sh`. It reuses Node >=24/npm or
  downloads pinned Node v24.22.3/npm privately (Linux x64/arm64), verifying pinned
  SHA256 over an HTTPS download. Shared Node/npm and repositories are unchanged.
  Linux access enforcement requires distro bubblewrap and flock (util-linux).
  Missing packages are disclosed before the existing single default-Yes install/update
  question. Consent permits exactly that apt package set, with sudo authentication
  on the original terminal before the detached worker. No per-tool approval or
  tool-time package installation is added. Both paths check actual sandbox execution
  with mandatory namespace/capability flags; host user-namespace/AppArmor restrictions
  or unsupported flags stop with actionable diagnostics, never weakened protection.
  The developer install-local path checks these requirements without invoking apt.
  Missing locked packages use npm ci. Native Codex checks use `--version` only.
- `app/install.ts` calls `installHarness`: no setup, model discovery, credential
  inspection/login, feature switches, service install or automatic chat/onboarding.
- Extracted installation roots only, not source. External AUGMENT_DATA_DIR is
  refused by installation. Runtime data overrides remain available separately.
- Register `~/.local/bin/augment` and exact marked PATH blocks in `.profile`,
  `.bashrc`, `.zshrc`. Never overwrite a foreign launcher or symlinked profile.
  The current shell needs a PATH export or a new shell. Other shells may need
  manual PATH configuration. Help must work without model configuration.
- Keep WebUI source, but no WebUI maintenance/test gate for this work. Retain
  Windows scripts as future work, not a verified installer target.

## Provider configuration and service boundary

`augment config` clears the screen and uses the owner-specified blue header/footer,
arrow focus and Space-selected single radio. Enter confirms the selected radio.
Custom API prompts for URL (default `http://127.0.0.1:11434/v1`) and masked optional
key, then queries the real authenticated model catalog and saves the exact selected
ID. The right-side port reference falls below on narrow terminals. Keys are stored
in a mode-0600 private credential file, never TOML values, process arguments or logs.
Failed discovery does not save an endpoint; retry/cancel is explicit.

OpenAI Subscription reuses compatible app/private Codex or installs the pinned
Augment-only runtime without global/Hermes changes, invokes built-in interactive
ChatGPT device authorization (`codex login --device-auth`) and verifies login before
saving. Open the displayed verification URL on your own computer and enter the code;
no browser or localhost callback listener is required on the Augment host. No model
list/default is invented.
No feature prompts or automatic chat are part of this command.

The default-Yes service question installs the native `augment daemon` on fresh
installs; explicitly enabled/commissioned inbound A2A retains its existing `serve`
mode. Neither path starts WebUI, commissions peers, downloads models or launches
inference servers. Choosing No finishes without contacting a service manager. Provider
selection is retained if optional service installation fails/cancels; the prompt
offers retry or finish without service. Existing exact unit ownership, foreign
fragment refusal, linger, restart and uninstall checks are reused.

### Native owner-local background runtime

`augment daemon` is the service's foreground entry point, not a detached sleep
loop. It owns a durable SQLite task queue and private Unix control socket. Use:

```sh
augment daemon status
augment daemon submit "Perform this explicitly requested background task"
augment daemon task <returned-id>
```

Status/results never call a provider. Submit is explicit authorization for a normal
Augment model/tool turn and may incur configured provider costs. The dispatcher
serializes submitted tasks through the existing CLI/Agent/Tools harness, saved
provider and separate history sessions. Ordinary terminal chat remains independent.
Idle startup does not construct a provider, run onboarding/dreaming, schedule work,
load WebUI or infer. Existing dream is an explicit provider-backed command, not an
automatic daemon duty; no cron/scheduler was added.

SQLite ownership locks are OS-released (never deleted as stale). The control socket
is mode 0600 in an owner-checked 0700 directory under `/run/user/<uid>` (fallback:
the process temporary root). The queue lives under `app/temp/background`; only the
same trusted OS account can submit/control it. This is not a tool sandbox. Pending
work is bounded to 32 tasks, prompts to 32 KB, control input to 64 KB and retained
per-task output to about 256 KB. Completed records/history remain until uninstall
or owner cleanup; this is not a general scheduled-job/retention system.

SIGINT/TERM/HUP stop admission, close idle IPC clients and signal the active CLI
worker to finish its current turn and save its transcript. The supervisor does not
force-kill its tools. Active and still-queued tasks are marked interrupted; no
unfinished work is automatically replayed on restart. Already-performed tools are
not undone. A surviving worker
lock after an unclean supervisor exit prevents recovery over active work. The
systemd unit owns the cgroup; manually running daemons need normal signal shutdown.
`augment restart` reuses the running-unit path; uninstall uses the recorded exact
fragment/hash before stopping/removing it. Manager tests are injected; native unit
parsing and actual daemon processes do not establish reboot/logout persistence.

## Destructive command

`augment uninstall` asks exactly once:

`Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)`

Only case-insensitive y/yes proceeds. Blank/other input/EOF cancel; no force flag.
Installation ownership is an explicit root device/inode plus exact launcher/PATH
registrations in `.augment-installation.json`. Remove the installation and its
contained belongings, not shared dependencies, unrelated files/services, outside
credentials or external data overrides. Nested symlinks are unlinked, not followed.
Root/source/symlink/changed-registration ambiguity fails closed. Legacy roots
without this ownership record need manual review, not guessed deletion authority.

The separate native service helper records exact unit/hash ownership when called
for a recorded installation. Uninstall checks the exact current-user fragment,
non-transient manager state and bytes before stopping/disabling; verifies inactive/
disabled before deleting the file and reloading. No glob-based unit removal,
shared linger removal or killing of unmanaged processes. Close other Augment
processes first. Service tests are injected seams, not actual manager/reboot proof.
Filesystem checks do not provide a lock against concurrent hostile modifications.
Partial failures are visible and retain remaining files; no crash-proof transaction
is claimed.

## Download and verification

The bootstrap template is rendered with a pinned URL/hash by
`development/distribution/prepare.py`. Safe extraction, bounded archives, atomic
no-replace destination publication and root-inode/hash-based failed-install cleanup
are retained. The internal success marker remains `Augment harness installed v1`
after PATH registration; it is not printed. Only after worker cleanup does terminal
configuration follow. Partial dependency/registration changes
preserve the destination for review. HTTP script delivery requires a trusted LAN.

Use isolated homes/workspaces only. Focused source tests plus the actual extracted
package/bootstrap lifecycle cover private Node acquisition, genuine locked npm
repair, unchanged stock files, model-free help, Bash PATH lookup, cancellation
including EOF, exact prompt count and confirmed removal with an outside sentinel.
No real installation is uninstalled; no guests, real models or WebUI runtime tests.
Startup regressions use provider/WebUI import tripwires, a fake unauthenticated
Codex executable, and a deterministic offline HTTP fixture bound to loopback.
See [distribution tooling](../code/development/distribution/README.md).
