# Install and run Augment

Linux harness-only installation from the complete extracted root:

```sh
bash app/install.sh
```

The installer asks only `Would you like to install the Augment? (Y/n)` (blank means
Yes; No/other input/EOF cancels). It installs at **`~/.augment`** only, refusing
existing files/directories/symlinks without overwriting them. Uninstall explicitly
before a fresh installation; there is no automatic migration or destination choice.
It obtains required runtime dependencies and registers
`~/.local/bin/augment`, with a marked PATH block in `.profile`, `.bashrc` and
`.zshrc`. Open a new terminal or run `export PATH="$HOME/.local/bin:$PATH"`.
After successful harness installation it automatically runs installed **`augment config`**
on the original terminal; no fresh PATH is required. Configuration finishes at the
shell, without chat. Cancellation/failure retains the completed harness: retry with
`augment config`. No feature/tool prompts are part of config. `augment --help`
works without a configured provider.

Fresh stock configuration has an empty `[provider]` table. `augment` and
`augment chat` (including `--prompt`) exit successfully with brief `augment config`
guidance before creating a provider or loading WebUI. `--model` alone does not
select a provider. Existing explicit Codex/HTTP settings remain configured; a
chosen Codex provider still requires its normal ChatGPT authentication.
Legacy model-only Codex configuration remains recognized. Help, offline `--demo`,
uninstall, restart and the existing legacy `augment setup` editor do not require
model configuration. `augment config` is the interactive provider configuration command.
Choose the provider first, using Up/Down to move, Space to select and Enter to confirm.
For OpenAI Subscription (ChatGPT), **Use existing configuration** checks existing Codex
sign-in and discovers its model catalog without logging in. **Reauthenticate with Codex**
runs the standard device sign-in, then shows the catalog. Custom/local installations
also offer existing-configuration reuse or full endpoint/authentication setup.
Discovered model IDs, keep-current and Codex-default choices use the same radio UI.
Reusing an existing connection changes only the model, preserves settings/comments and
private key files, and skips service setup. Missing authentication gives an actionable
no-save error. Escape/Ctrl-C cancels without saving. Restart Augment after a model change.
Terminal chat never loads/starts the WebUI listener; use explicit `augment webui`.

Node >=24 and npm are reused when available. Otherwise pinned Node v24.22.3/npm
are downloaded over HTTPS, SHA256-checked and installed privately under
`app/node-runtime/` (Linux x64/arm64, compatible libc required). No repository or global npm modifications.
Linux levels 1–4 (including fresh/default Level 3) require distro `bubblewrap` (`/usr/bin/bwrap`) and
`flock` (`util-linux`). Missing packages are named before the existing install/update
question; Yes authorizes exactly those apt packages. sudo authentication, if needed,
uses the original terminal, not a second Augment approval. Both paths verify real
namespace/capability execution before changing the installation at restricted levels.
An existing valid Level 5 selection skips Bubblewrap installation and probing; flock
remains required. Level 5 runs directly with OS-account access and no automatic sudo. Unsupported flags
or host user-namespace/AppArmor restrictions stop with diagnostics; no host security
policy is disabled. Non-apt systems need administrator package provisioning.
The developer `install:local` path checks these prerequisites without running apt. Missing runtime dependencies use
`npm ci --omit=dev --no-audit --no-fund`; complete packaged dependencies are reused.
Base utilities must already be available: Bash, curl, Python3, mktemp, setsid,
tar and Linux libc renameat2 for the LAN bootstrap. Linux x64 is exercised;
Windows scripts remain retained/unverified future work.

The administrator's pinned bootstrap must be downloaded to a private file before
execution, not piped into Bash. It refuses existing destinations. Fresh incomplete
installations are cleaned only when their original inode/inventory still match;
added/changed files preserve the tree. Completion records successful harness/PATH
installation, not model setup. HTTP LAN downloads require trust in that LAN/script;
the checksum alone does not authenticate HTTP bootstrap delivery. The heading and
completion use Augment Blue (#169CAC) truecolor; routine output is hidden behind
animated installation dots. Errors are shown; interrupts stop the animation.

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
ChatGPT login and verifies login before saving. No model list/default is invented.
No feature prompts or automatic chat are part of this command.

The default-Yes service question reuses the existing commissioned A2A `serve` mode
when available. **Fresh background service is blocked:** existing other service
mode is WebUI, and fresh A2A is not commissioned. Config reports that boundary and
offers retry, finish without service, or cancel; it never silently starts WebUI,
commissions peers or substitutes an idle timer. A successful provider selection is
retained if the later optional service step fails/cancels. Existing unit ownership,
restart and uninstall checks are reused. Service tests inject manager operations;
actual controller host services are never created. A general fresh harness service
needs an owner decision rather than invented semantics.

## Terminal conversation

Ctrl+Left/Right moves by whitespace-delimited word without inserting characters.
Terminal mappings that send Meta-b/f (ESC b/f) are supported too.
Enter sends the complete draft. Shift+Enter inserts a newline when the terminal
supports a distinct modified-Enter encoding; Augment requests Kitty disambiguation
and xterm modifyOtherKeys and accepts both encodings. A terminal/SSH client that
sends identical bytes for Enter and Shift+Enter cannot be distinguished by the app.
In that client, configure Shift+Enter to send `ESC [ 13 ; 2 u` (without spaces),
or use multiline paste. No claim is made that every client honors negotiation.

Bracketed multiline paste preserves blank lines, indentation and trailing newlines
as an editable, unsent draft. A separate Enter sends once. For an older client
without bracketed paste, press Ctrl+V **before** pasting, then Ctrl+V to finish
without sending. Ctrl+C during an unfinished paste retains its draft and ends
paste mode. Typed and unmarked pasted Enter bytes otherwise cannot be distinguished.
Arrow keys edit across lines; the composer shows a bounded three-row viewport.

The composer remains editable while working. Escape cancels the current turn and
keeps the draft. Submitting a new message interrupts and steers, retaining the
original goal and completed results. Additions, corrections and replacements are
passed verbatim in order to the next decision; the model interprets their meaning.
No competing continuation runs. A shell child process group is stopped/reaped;
other admitted actions finish at a safe boundary before the next turn starts.
The UI says it is waiting, not that an in-flight action has already stopped.
Cancellation cannot undo completed/external side effects; inspect recorded results
before retrying. Partial reply previews are retained as interrupted/unverified,
not successful final replies. Ctrl+C is still quit, not a copy shortcut.

Normal mouse drag belongs to the terminal, with no Shift-drag requirement. Use its
ordinary copy/paste actions. Wheel scrolls native terminal scrollback; PgUp/PgDn
also browse Augment's retained history and Ctrl+End returns to latest. Earlier
committed output is archived into native scrollback as it leaves the dock. Reading
a retained page anchors it across incoming output; terminal scrollback capacity and
selection behavior are still owned by the terminal. No clipboard is automatically
read, written or logged, and private forms keep passwords masked.

Set top-level `agent_name = "Your name"` in `config/augment.toml` to override terminal
labels. Empty/omitted uses the soul's personal name, then AUGMENT. Reviewed onboarding
fills an empty setting with the agreed soul name; existing explicit overrides win.
Names are sanitized/bounded for the terminal. Reopen chat to see manual edits
immediately; routine personality and completed-turn refresh also rereads the value.
This does not rename the product, paths, service or authenticated agent identity.

## Failed-update recovery

Rerun the public installer and approve the update normally. New updater transactions
journal recovery state before stopping services or exchanging whole roots. An
unverified interrupted cutover is rolled back only if its candidate is unchanged
and has no consumers; a verified cutover is kept. Previously running owned services
are restored; previously stopped services stay stopped. Retry then continues the
update without rerunning configuration. Handled preparation/cutover errors retain
or restore the original installation. A failed rollback retains both complete copies
and the recovery record for the next installer retry.

Keep the canonical `~/.augment` path. Do not move retained copies into use or edit
embedded launcher/service arguments: recovery exchanges the original root inodes
back at the same path. Close work normally rather than killing an SSH shell or
forcing a service stop. Newer candidate edits, changed/missing copies or ownership,
changed native registrations and still-draining services refuse automatic recovery
rather than losing owner work. Retained-copy conflicts need review. Records cover
updates started by this updater, not unrecorded historical failures. Process-death
recovery is tested; complete power-loss durability is not guaranteed.

## Uninstall

```sh
augment uninstall
```

Exactly one prompt:

> Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)

Only `y`/`yes` proceeds (case-insensitive). Blank, other input and EOF cancel.
No force flag. The installer ownership record binds the root inode, launcher,
PATH blocks and any separately commissioned native service. Confirmed uninstall
removes the installation/data tree, its unchanged launcher/PATH entries, and
recorded services after exact file/hash/manager checks and verified stop/disable.
Nested symlinks are not followed. Shared system dependencies, outside credentials,
external data, other services and user linger are untouched. Empty shell files
and parent directories can remain. Changed/unverifiable registrations, source
roots, symlink roots and legacy installs without a record require manual review.
Close unmanaged Augment processes first; uninstall does not kill them. Handled
failures can be partial and retain the remaining installation for review; this is
not a crash-proof transaction or a lock against concurrent hostile file changes.

Belongings live in `config/`, `identity/`, `memory/`, `skills/`, `tools/`, `mods/`
and `workspace/` inside this root. Everything inside is deliberately lost on Yes.
`AUGMENT_DATA_DIR` selects separate runtime state but never authorizes deleting it;
installation refuses an external override. Source execution is refused: generate
and extract an isolated package. Never run destructive tests over real user data.

WebUI code remains present but has no installer maintenance/acceptance gate.
Windows, real model authentication and native service
boot/logout are outside this increment's verification.
