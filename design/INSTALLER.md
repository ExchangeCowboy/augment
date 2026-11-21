# Linux terminal installer contract — first increment

Owner narrowed implementation to **Linux terminal-only**. Windows remains a future
target; existing Windows scripts are unchanged. This is an unsandboxed alpha,
not completion of the planned five security levels or a public-release security gate.

## Reuse and entry points

- `code/install.sh` is the dependency-free Bash bootstrap; installed as
  `app/install.sh` by the existing local generator and release builder.
- `app/install.ts` orchestrates the terminal flow, reusing `runSetup`, stock
  create-only seeding, config transactions, Codex discovery/login checks, the
  existing native CLI, and existing first-chat onboarding. No replacement harness,
  browser wizard, new npm dependency, PATH change or broad tool-to-mod migration.
- Source execution requires explicit `AUGMENT_DATA_DIR`; normal extracted execution
  uses that product root unless overridden. Settings/identity/history are belongings,
  not replacement source files. Installer tests use separate stock roots/workspace.

## Dependency contract

Detect Node>=24, working npm, direct production dependency manifests and a runnable
bundled native Codex binary. A missing/broken prerequisite produces one approval:

`I need to install a few dependencies (listed below). Please approve those installations (Y/n)`

The actual missing list follows; blank approves, No stops. The explicit apt argv
contains exactly the approved missing OS package names: nodejs only, npm only, or
both. Working prerequisites are never added explicitly. Normal package-manager
transitive dependencies can still be selected by apt. The Node candidate gate
applies only when nodejs is missing/broken, not to an npm-only repair.
Existing complete bundled runtime can install offline. Automatic OS package installation is bounded to apt
with a preconfigured Node>=24 candidate when Node needs repair; no repositories, curl-to-shell or global
npm packages are added. Missing locked runtime uses normal `npm ci --omit=dev
--no-audit --no-fund`; recheck follows. Unsupported package managers/candidates,
missing permissions, npm failure and failed native verification are visible stops.
A real isolated missing-runtime install is exercised, not only simulated commands.
OS package installation itself is not exercised on the owner's host.

Codex is already in the dependency lockfile. Subscription selection explains that
dependency and authorizes its installation/verification without a second approval.
Its bundled runtime is shared packaging even for HTTP users; this increment does
not prune optional provider packages. No other agent's credentials are copied.
Login checks discard auth diagnostics; actual interactive own-account login is
offered after a failed check. No silent billable API-key fallback.

## Terminal decisions and persistence

1. Open setup directly; no disclosure/alpha approval step.
2. Ordered model choices: Subscription (ChatGPT/Codex), API key, Local (or LAN) Model.
   HTTP asks URL, optional environment variable name, queries `/models`, then offers
   discovered model numbers. Manual ID fallback is available. Discovery is limited
   to four seconds, 256 KiB, 256 IDs of at most 512 characters; redirects and control
   characters are rejected. No generation occurs during discovery. Exact IDs survive
   saving and runtime validation. Private literals and conventional private names
   support plain HTTP; public endpoints require normal verified HTTPS.
3. Individual tool switches. Fresh stock defaults ON for dream, clock, web_read,
   web_search, update_memory, update_soul, run_command, search_history; Cortex/A2A
   OFF. Unlisted tools retain existing defaults. Existing modified config/history
   or an installer completion marker prevent reapplying new-stock defaults.
   Freshness compares the selected config against source-owned stock SHA256s in
   `app/installer-defaults.json`, never against the live product config; this also
   works when product=data without a marker/history. Changed tool configs retain
   their bytes when their existing selections are accepted. Update the stock hash
   file deliberately when shipped TOML defaults change; the regression checks all
   stock hashes/names. This is provenance detection, not tamper-proof security.
   Existing first-run onboarding prerequisites still block incompatible disabling.
   Clock remains the sole migrated mod; mod lifecycle activation is still governed
   separately by the existing restart-only mods config.
4. Explicit save reuses handled-I/O recovery/config concurrency checks. Settings
   already saved remain saved if later login/service fails; there is no fake
   transaction spanning packages, authentication, service and config.
5. `Run Augment as a service?` defaults Y, displayed with `(Y/n)`.
6. Launch actual terminal `chat`; existing personal-onboarding skill runs on first
   use. The installer opens no browser. Existing native WebUI behavior is unchanged.
   Child chat failures propagate a nonzero exit code.

## Service contract and bounded claims

Native systemd **user** unit `augment.service`; no wrapper dependency. Exact Node,
CLI and selected data root pinned, with systemd escaping and 0077 umask. Enabling
service also consents to enable-linger for the current user if needed (OS permission
may be required). Disabled WebUI rejects service setup before manager/unit changes.
Before linger or file/enable writes, read-only manager LoadState/FragmentPath/
Transient/UnitFileState inspection must prove absence, and native
`systemd-analyze --user unit-paths` locations are checked with lstat (including
masks/dangling symlinks). Existing loaded, alternate-path, masked/transient or
unverifiable units fail closed. Recheck absence after linger authorization.
New file creation is exclusive and read back. After daemon-reload, before enable,
after enable and before success attribution, the manager must resolve the exact
new fragment and its bytes must still match. Enabled/active states are checked.
Handled failure disables/removes only after a fresh ownership check; ambiguous
ownership leaves the file for manual review without stop/disable/removal/reload.
These checks are not an atomic exclusion against a concurrent hostile service
manager/file writer. Linger is not rolled back. Native parser acceptance is tested.

This runs the existing native WebUI runtime independently of terminal/browser,
including boot/logout with linger. It is **not** a new cron scheduler or A2A daemon.
API-key variables must be provisioned privately in the user manager; terminal
secrets are not written to units. An existing unit requires manual management.
Enabled/active checks are not model readiness or reboot acceptance. No owner
service was installed/stopped/modified in testing; real service start/boot/logout
remains an acceptance gap, not a proven platform result.

## Security work explicitly deferred

There is no enforced five-level filesystem policy behind setup/Admin today.
Arbitrary `run_command` and trusted executable extensions retain host account
permissions. Existing skill guards/provider read-only native capabilities do not
sandbox harness tools. Do **not** present a persisted number as isolation.

Universal read-only agent protection for `souloverride.md` and `augment.md`, including
shell rename/delete/replace, and trusted owner-override runtime composition remain
unimplemented release requirements. Custom semantics, intermediate names and level
default remain unresolved. No level selector/default or Admin protection badge is
added by this increment. There is no replacement approval or warning ceremony.
The owner's current correction removes the earlier default-No alpha gate.

## Download lifecycle

The bootstrap owns only a newly published inode (atomic no-replace rename), with
an initial file hash inventory and exact installer-generated changed-file hashes.
It refuses every existing destination. Failed/cancelled setup deletes only the
owned, otherwise unchanged tree; unknown added/changed files, replaced roots or
unresolved service cleanup preserve it. Completion marker v2 is written only after
login and service setup and includes a per-bootstrap token. It precedes chat, so
chat exit/error never rolls back a successful install. Direct in-place installs
have no bootstrap tree ownership and never trigger directory deletion. Handled
INT/TERM cleanup is best-effort; SIGKILL/power failure cannot execute traps.

## Evidence and recovery

[Installer report](../testing/results/installer/usability-fix/REPORT.md) identifies final archive,
manifest/source hashes, all touched source paths, command results, RED/GREEN logs,
isolated runtime roots, exact limitations and verified backup/restore instructions.
Original owner-generated installation is deliberately not refreshed by these tests.
Windows execution, real provider authentication/model behavior, apt install and
native user-service boot/logout need their own authorized acceptance.
