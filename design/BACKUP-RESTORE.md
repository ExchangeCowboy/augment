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

The agent requests backup through **Run Command** using `{"command":"augment backup"}` (or a quoted owner-approved destination). There is no dedicated backup tool and no mandatory backup-guide reading gate. The native CLI form always returns a tracked job receipt, not completion. Copy its `id` into `{"operation":"status","job_id":"..."}` to inspect that exact job or use `operation:"cancel"` to cancel its original handle. Do not append `&`, invent completion or relaunch after an uncertain result. Disabling Run Command removes agent backup capability; the direct owner CLI remains available.

The same backup permission checks apply before launch and at managed admission. Snapshots and encrypted vault state remain opaque to restricted ordinary file/shell tools. The default works at Levels 2, 3 and 5, and Level 4 with installation scope; Level 1 or workspace-only Level 4 must ask the owner to run the CLI or change scope. No automatic elevation occurs. Explicit outside destinations require grants; the only destination inside the installation is its exact `backup/` collection. Code and data must be in the same installation; split development data roots refuse rather than claiming a whole-installation copy.

## Consistency and publication

Linux recovery shares the updater's serialization lock. New CLI writers are refused while a recovery admission is held; existing terminal/WebUI chats remain open. Agent backup jobs are queued until the admitted turn and frontend persistence complete, then use the existing process-group runner outside that chat execution window. The same direct-owner CLI waits for its result without blocking an Agent event loop.

Live capture first initializes read-only SQLite connections and their sidecars without retaining backup snapshots. It then measures the source's complete path/type/inode/size/mtime/ctime inventory **before** acquiring and retaining SQLite read transactions, copies once and verifies that inventory again; any concurrent mutation during snapshot acquisition or copying refuses publication, including writes that restore the original mtime. Once the source copy is complete, hash/layout/integrity verification operates on the immutable stage and conversation can continue. This is a stable-copy window, not an atomic multi-database snapshot under continuously changing writes. A refused capture requires a quiet window, not automatic retry. The legacy frozen-engine protocol remains internal compatibility, not the native CLI's live path.

Real phases/counts are exposed as runtime events in terminal output and per-conversation WebUI Activity. Generic process receipts live in `app/temp/command-jobs/`; they and the exact coordination databases are not backup data. Queued, running, succeeded, failed, cancelled, timed_out and unknown are distinct states. A process/receipt recovered without its original live handle becomes unknown and is never replayed or signalled by a guessed PID. Graceful frontend shutdown cancels and reaps that runtime's outstanding jobs. Timeout/cancellation can leave partial effects or staging; only the verified terminal CLI result permits a success claim. No provider request is replayed.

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
