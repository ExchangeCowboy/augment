# Memory and dreaming

Augment starts each chat with his harness, self-authored soul, owner overrides,
compact memory and user profile. Conversation context itself starts empty.
Identity lives under identity/ and compact memory under memory/memory.md.
The installed product keeps all state inside its augment/ root; source defaults
live under code/ with the same identity and memory layout.

## Authority and recall

Factual authority: active context > memory.md > today.db > memory.db >
corememory.db > state.db. The model interprets whether statements actually
conflict, rather than treating every newer sentence as a correction.
Harness and souloverride.md establish operating guidance, not factual ranking.
user.md is a compact profile reconciled under the factual hierarchy.

All databases live in the selected data directory's memory folder:

| File | Responsibility |
| --- | --- |
| today.db | New conversation experience waiting for a dream |
| memory.db | Reconciled searchable knowledge, source quotes, status and dates |
| corememory.db | Archived Augment experience, dream inputs, plans and reports |
| state.db | Optional read-only Hermes archive, used last |

recall searches today, core, or legacy. Search results carry session and entry
identifiers. Supply those identifiers to recall to read original content in
bounded chunks. search_memories searches operating knowledge; search_history
still reads older JSON transcripts. Tool definitions and current verified
results establish capability. Old claims about connections never grant access.

Existing memories.sqlite is copied through SQLite backup into memory.db on first
use, retaining the original. Existing JSON transcripts remain available through
search_history; they are not automatically placed in the daily dream queue.
Put a closed, consistent Hermes database backup at memory/legacy/state.db. If copying
from a running Hermes instance, use its backup facilities or SQLite backup;
copying only a live database without its pending WAL can omit recent entries.
The adapter supports Hermes messages/messages_fts tables and checks required
columns. Unsupported schemas fail visibly without modifying the archive.
No founding dream or automatic import from Hermes is performed.

## Daily use

Before asking for missing context or guessing at an ambiguous reference, Augment
checks today's memory once with recall(layer="today"). Self-contained questions
need no lookup. An unresolved reference calls for honest uncertainty and a
clarifying question, not repeated checks for the same gap. This is default
harness guidance, not a new runtime guard or automatic transcript replay.

- /dream processes the daily queue. /memory is an alias.
- /dream <id> resumes an interrupted dream or reconsiders a completed one.
- augment dream [id] runs the same work without entering chat or onboarding.
- The dream tool exposes reports; it does not execute host operations.
- update_user writes user.md. update_memory writes memory.md. Each is under
  4,000 characters. update_soul still requires current profiler delivery and
  keeps soul.md under 2,000 characters.

Dreaming works in bounded batches (up to 16,000 source characters/40 entries)
with at most 12 decisions per batch. The normal max_decisions setting limits
batches per run. Excess daily work remains queued and is reported.
Sources include saved user, assistant and tool entries, but persisted facts
must quote delivered user/assistant evidence. Tool requests during a dream are
restricted to operating-memory lookup. No shell or action replay is available.
The model chooses what matters, reconciles contradictions, and proposes file
edits with reasons. A reported override conflict prevents a soul replacement.

Plans retain old file contents, source identities and operating-memory revision.
Memory commits are transactional and idempotent. File publication is recoverable,
not one atomic transaction spanning every file. Newer edits invalidate an
uncommitted plan; rerunning regenerates it. If memory was already committed,
recovery preserves newer file changes and reports skipped stale replacements.
Previous file versions live under tools/dream/revisions/<id>/.
Archival and daily removal commit together using attached SQLite databases.
today.db is emptied by record deletion, not unlinked under concurrent writers.
The captured-entry ledger prevents saved sessions from repopulating processed
experience. Original JSON transcripts remain as an additional record.

Dream IDs and inputs survive clearing the daily queue. Reconsideration includes
current files, recent user context and operating-memory lookup; old batches
must not override newer knowledge. Exact existing forgotten/superseded records
are not revived. Interpretation and paraphrase reconciliation still depend on
the model's judgment; these are not guarantees of perfect memory.

## Owner overrides and scheduling

Edit augment/identity/souloverride.md yourself. An empty file means no
overrides. Augment may identify a blocking line and recommend changing it, then
provide /dream <id> to reconsider. There is no override write tool; apply_patch
rejects it. Shell access is still host access, not an isolation boundary, and
the harness explicitly forbids editing or bypassing overrides through it.

On Windows, run the tools/dream/schedule-dream.ps1 to register a daily task:

```powershell
& .\augment\tools\dream\schedule-dream.ps1 -Hour 3 -Minute 0
```

The task runs hidden under the current interactive user, with no stored password
or elevated privilege. The user must be logged in. It starts after a missed
trigger when available, prevents overlapping instances, and has a four-hour
limit. Times follow the Windows local timezone. -Remove unregisters the task;
tools.dream=false disables processing even while the task exists. Scheduled
work uses the explicitly configured provider and never silently switches to an
API-key provider. Morning reports and unfinished IDs appear at chat startup.
An idle-running chat can use the dream report tool without restarting.

See [the development plan](MEMORY-DEVELOPMENT.md) and [handoff](HANDOFF.md).
