# Install Augment — Linux harness alpha

The installer installs the harness and required runtime dependencies, then puts
`augment` on PATH. After successful installation it automatically invokes the
installed **`augment config`** on the original terminal. Configuration returns to
shell without chat; cancellation/failure retains the completed harness for retry.
No feature/tool prompts are included.
Windows remains a future installer target; existing Windows scripts are retained
but are not covered by this Linux installer contract. WebUI code is retained, not
an installer acceptance gate.

## Download and install

Download your administrator's bootstrap script to a private file and execute it
with Bash, keeping terminal input available (do not pipe it to Bash). The single
install question defaults to Yes; destination is fixed at `~/.augment`. Existing
files/directories/symlinks are refused.
The pinned archive is checksum-checked before bounded, no-link extraction and
atomic publication. HTTP distribution is for a trusted private LAN; the pinned
hash detects archive changes but cannot authenticate a script downloaded over HTTP.

For an already-extracted complete `augment/` directory:

```sh
bash app/install.sh
```

The folder is the installation and data home. Keep it in place. Node >=24 and a
working npm are reused if available. Otherwise the installer downloads pinned
Node v24.22.3 plus npm from nodejs.org over HTTPS, checks a pinned SHA256, and puts
it privately under `app/node-runtime/`. Automatic private Node supports Linux
x64/arm64 with compatible libc; this package was exercised on Linux x64 only.
No apt packages, repositories or global npm packages are changed. A missing/broken
locked runtime uses `npm ci --omit=dev --no-audit --no-fund`. Bundled Codex is checked
with `--version`, not a login/authentication command. Missing base utilities or
network/runtime failures stop visibly. The bootstrap requires Bash, curl, Python3,
mktemp and Linux libc renameat2; private Node acquisition also requires tar.

The launcher is `~/.local/bin/augment`. The installer adds one marked PATH block to
`.profile`, `.bashrc` and `.zshrc`, preserving other shell content and refusing
symlinks/conflicting registrations. Open a new terminal, or in the current one run:

```sh
export PATH="$HOME/.local/bin:$PATH"
augment --help
```

Help works without a configured provider. `augment config` selects a Codex ChatGPT
subscription (existing Codex default model) or a custom OpenAI-compatible endpoint
with a masked optional API key and an actual discovered model ID. API keys are
stored in a private mode-0600 file, not argv/logs. Config is separate from legacy
`augment setup`. Unsupported shells may need a manual PATH entry. Existing
launchers from another installation are not overwritten.

The existing non-WebUI background mode requires commissioned A2A. On a fresh
installation, config reports this blocker and lets you finish without service;
it does not enable WebUI, commission peers or create a meaningless idle daemon.

## Failed or interrupted updates

Rerun the same public installer command and approve the update normally. Do not
uninstall, move `.augment` to a saved-copy path, run a retained copy in place, or
rewrite launcher/service arguments. Their embedded paths must keep naming the
canonical installation at `~/.augment`.

New updater transactions record recovery state in the private bootstrap cache
before stopping a service or exchanging roots. An ordinary failure restores the
old root. After a hard interruption, installer retry reverses an unverified
cutover only when its candidate is unchanged and has no consumers; a verified
cutover is kept. Recovery restores the previously running owned service, leaves
previously stopped services stopped, then continues the requested update. Both
copies remain available until recovery and service restoration finish. Repeating
the installer after recovery is safe; configuration is not rerun.

If the candidate has changed since interruption, a copy is missing, ownership or
service registrations changed, or a service is still draining, recovery refuses
and retains the copies. Close active work normally; do not kill an SSH shell or
force a service stop. A changed candidate needs review rather than automatic
rollback that could erase newer owner work. The error names the retained paths
when rollback fails. These records cover updates started by this updater, not
unrecorded older failures. Process-death recovery is tested; power-loss durability
of all filesystem data is not guaranteed.

## Belongings and uninstall

Configuration, identity, memories, skills, tools/mods and workspace live inside the
installation. `AUGMENT_DATA_DIR` can select separate runtime data, but is not deletion
authority: the installer refuses an external override and uninstall never deletes
an external override. Source installation is refused; build/extract a package.

```sh
augment uninstall
```

Exactly one confirmation is shown, with this literal text:

> Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)

Only `y` or `yes` (case-insensitive) proceeds. Blank, other input and EOF cancel.
There is no bypass/force flag. Yes removes the recorded installation tree and all
belongings inside it, its exact owned launcher and marked shell PATH blocks, and
recorded native service registrations after hash/manager ownership checks and a
verified stop/disable. It does not follow nested symlinks, remove shared Node/npm
or other system dependencies, outside provider credentials, unrelated services,
external data roots or user linger settings. Close other Augment processes first;
unmanaged processes are not killed. Files in the installation are deliberately
lost, including workspace files. Empty shell files/directories may remain.

Ownership is recorded in `.augment-installation.json` with root device/inode and
exact external artifacts. Changed launchers/PATH blocks, replaced roots, foreign
service fragments, unregistered legacy installs and unverifiable service state
fail closed for manual review. This is not an adversarial filesystem lock or a
crash-proof uninstall transaction. A partial service/PATH failure keeps remaining
installation files for review; do not treat it as successful removal.

The bootstrap cleans a failed fresh destination only while its original inode and
inventory still match. Added/changed files (including partial private dependencies
or external PATH registration) preserve the destination for review. The completion
marker is written after harness/PATH registration, never after model setup. No
successful installation is rolled back for a later separately invoked chat error.
SIGKILL/power loss cannot run cleanup.

## Development verification

Use isolated stock workspaces/homes only; never uninstall an everyday installation.
Run npm commands from `code/`. The focused tests are `development/tests/uninstall.test.ts`
and `linux-bootstrap.test.ts`. `development/distribution/exercise_config_installer.py`
exercises the final pinned download/install/config/shell/cancel/retry/uninstall lifecycle;
`exercise_config.py` covers sized PTY selection, masking, signals and offline HTTP/tool turns.
The older harness-only exercise remains historical,
optionally including an actual missing-dependency npm repair. Service checks use an
injected runner, not the host manager. No guest, model, WebUI or reboot test is
implied. See [distribution tooling](code/development/distribution/README.md).
