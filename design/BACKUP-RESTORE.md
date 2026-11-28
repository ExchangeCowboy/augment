# Whole-installation backup and restore

```
augment backup [parent-directory]
augment restore <backup-folder>
```

Backup captures **everything inside the active Augment installation**: application
code, dependencies, all mod packages and their data, settings, identity, memory,
workspace, custom skills (including supporting files), and the encrypted vault and
its matching local key. Nothing outside Augment is copied. Provider logins kept
outside Augment, OS packages, user services and other machine configuration are
not part of this backup. External symlinks remain links; their targets are reported,
not followed. This is same-machine recovery, not an OS/machine migration feature.

The optional location is the **parent directory**. The default is `.augment/backup/`.
The published folder is `<AgentName>-YYYYMMDD-HHMM/`, using the personal name from
`soul.md`, sanitized for a filename (fallback Augment). Its relative layout matches
the installation. Backup collections are not recursively copied. Other nested
destinations inside Augment are refused. Existing names are never overwritten.
Concurrent requests and requests less than 60 seconds apart are refused with:

> Backup is already in progress or too new. Wait 60 seconds and try again.

The agent has a discoverable `backup` tool. “Back yourself up to <path>” is enough;
it need not invent a shell command, elevate filesystem grants or expose keys in
chat. The destination must be inside the owner's selected filesystem scope. At
restricted access levels, snapshots and vault data remain opaque to ordinary
model file/shell operations. The owner may use the CLI directly. The tool's
result includes only operational metadata, not file contents or credentials.
For the normal default, send `{}` (omit location), not a guessed workspace folder.
The default works at Levels 2, 3 and 5, and Level 4 with the installation granted.
Level 1/workspace-only Level 4 cannot authorize a whole-installation backup: ask
the owner to run `augment backup` directly or adjust scope. The tool never raises
permissions. Explicit destinations outside the installation still require grants;
the only allowed destination inside it is the exact installation `backup/`.
Code and data must be in the same installation. Split development roots selected
with `AUGMENT_DATA_DIR` refuse rather than publishing an incomplete data-only backup.

## Consistency and publication

Linux recovery shares the updater's admission/serialization lock. New normal CLI
writers are refused while recovery runs. The calling Node process synchronously
waits for the engine: its JavaScript writers cannot run, but the foreground job
stays alive and retains terminal ownership. It is never sent SIGSTOP. Other open
terminal chats must close normally first; recovery refuses rather than suspending
them and handing their terminal to Bash. Registered nonterminal installation
processes and the caller's children are briefly suspended with PID/start-time
identity; unknown file-owning processes cause refusal. A separate pipe guardian
resumes paused processes even if the recovery worker is killed. SIGINT/SIGTERM
clean up the worker's admission and staging; a five-minute worker timeout bounds
the synchronous wait. Busy/recent refusals still require the full 60 seconds.
Before the synchronous wait, the runtime names the destination and explains that
input pauses briefly but the chat stays open. The worker reports real copy,
verification and publication phases, with entry counts/continuing hash or sync
activity during longer work (no guessed percentages). In the TUI these use the
reserved activity row; the final verified path or actionable failure is retained
in chat output independently of the model's next response.
No provider request is replayed. Trusted third-party code remains trusted account
code, not a sandbox; close unsupported external writers before recovery.

SQLite databases use SQLite's snapshot API and integrity check, incorporating
committed WAL transactions. A busy/unrecoverable database refuses the capture.
Snapshots do not contain live sockets or the exact named coordination databases
for service locks, background-work locks, A2A session ownership and WebUI ownership.
Other temp files and owner data are retained. Relevant executable/file modes and
symlinks are preserved. Owner-only staging is verified against a versioned
SHA256/layout manifest before no-replace publication. Failed copies do not publish
a successful-looking backup. There is no automatic retention/deletion policy.

## Recovery

Restore validates the manifest, hashes, paths and layout **before** asking the
owner. It requires an interactive direct-owner default-No confirmation; there is
no model-supplied `yes` argument or unattended `--yes` bypass. The engine stages and
verifies the backed-up code **and** belongings before gracefully draining existing
supported writers and exchanging the installation atomically. The prior root is
kept under an adjacent `.augment-restore-*/rollback/` directory (or `product/` if
interrupted just after exchange). Existing `backup/` remains preserved and a backup
inside it stays available through recovery. Machine-local installation registration
is retained with its new inode, rather than copied from historical registration.

Services remain stopped after success. Open a **fresh chat**; never continue an old
process against restored files. There is no automatic work replay or service
activation. If the original installation is completely lost, **reinstall Augment
first**, then run `augment restore <saved-folder>`. Keep saved backups private:
they contain the encrypted vault *and its key*, not just public source files.

## Folder convention

Packages live in lowercase `mods/`. Persistent mod-specific state lives in
`data/<modname>/`: password-vault, diagnostics, A2A databases, teaching state and
Cortex documents. The upgrade paths preserve contents and refuse conflicting
uppercase/lowercase package trees or legacy/current state; they never merge two
conflicting stores. Core `memory/mainmemory.db`, WebUI conversation memory and
shared Dream/Remember records remain memory, not arbitrary relocated mod state.
The vault no longer creates `private/password-vault/`; diagnostics no longer creates
root-level `diagnostics/`. Private harness state (including automatic-skill review)
remains `private/`, not a mod data store.
