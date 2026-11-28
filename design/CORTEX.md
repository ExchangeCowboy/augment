# Cortex mod

Cortex is Augment's local maintained Markdown reference library, independent of
Obsidian and separate from conversation, daily experience and operating-memory
stores. Documents live in the selected root's data/cortex. Nothing is imported
from another agent or seeded into owner documents. New installations start empty.

The cortex tool supports search, read, create and update. Search returns up to five
lexically matching section excerpts with relative paths, line ranges and SHA256
revisions. Read returns at most 60 lines/4000 UTF-16 characters; when partial,
continue with next_line and next_column. Column positions use UTF-16 code units.
Create never overwrites. Update requires a current read's revision and one exact,
nonempty, unique old_text passage; all unrelated bytes remain unchanged.

Before every normal owner-model decision, including tool continuations, the latest
owner message is used to retrieve fresh relevant excerpts. They are disposable
cortex_reference tool-role evidence, not personality or instructions, and are
excluded from saved transcripts and compaction input. A model's own subsequent
answer or explicit read tool result can still appear in ordinary history. References
cannot grant permission; current owner context and operating rules take precedence.
The restricted incoming A2A task runner has neither this retrieval nor cortex tools.
Owner-authorized [teaching](TEACH.md) adds a separate exact-path locally permitted
import and supplies only that lesson's documents to a task-only demonstration;
it does not grant peers general Cortex access. Its internal whole-document
replacement uses the same revision/recovery writer, including empty originals.

Cortex lives entirely in `mods/cortex/`, including its tool/store and `onBeforeTurn` retrieval hook. No component is copied into main tools or skills. New installations default enabled. `augment mods` and Admin → Mods share `config/mods.toml`; disabling Cortex removes its tools and automatic hook on the next normal restart, retaining all documents and settings. Explicit existing mod/tool/main-config disables are preserved. Fresh legacy setup no longer proposes Cortex disabled; A2A defaults are unchanged.

config/cortex.toml is create-only. enabled=false suppresses direct tools and all
automatic reads/imports. automatic=false leaves explicit tools available but skips
automatic retrieval. Settings apply on normal relaunch, not hot reload. No timer,
provider wakeup, network service, database or stale index is added.

## Bounds and limitations

Each scan considers at most 512 directory entries, 128 valid documents and 2 MiB
of document data, with maximum eight path components and 64 KiB per file. Search
returns five excerpts, at most 24 lines/1000 characters each; the automatic whole
serialized entry has a hard 16,000-character limit. Scan limits, skipped invalid
files and depth limits report partial=true. A failed automatic read reports unknown,
not absence. Empty/no-match results add no context. Documents with invalid UTF-8,
control characters, symlinks, multiple hard links or invalid paths are rejected.
Document paths use portable ASCII letters/numbers/spaces/dots/dashes/underscores;
query/content matching supports Unicode. Hidden files and revisions are not searched.

This is lexical retrieval, not semantic recall or an exhaustive index: synonyms,
short words and common stopwords may not match; bounded scans can omit documents.
Unrelated sections without a query match are omitted. A matching section can still
contain private facts; this is relevance filtering, not a security classification
system or an authorization boundary against arbitrary local processes. Automatic
queries use only the newest owner message, not the entire conversation.

Cortex writers coordinate through an exclusive per-document .lock. Before publishing
an update, the original inode moves to a hidden data/cortex/.revisions UUID file,
is checked again, and the replacement is published with a no-clobber hard link.
A conflicting recreated destination is never overwritten; originals remain available
for recovery. Successful updates return previous_path. Existing open editor handles
can still write to the retained original. This is conflict detection with recovery,
not arbitrary-editor filesystem compare-and-swap, a hostile-filesystem sandbox or
crash-atomic editing. Readers can briefly observe the document absent during commit.
Recovery versions are not automatically pruned. After interruption, inspect the
original/revision and stale .lock before removing the lock or restoring a path.
Do not restore older content over a newer owner edit. Filesystem hard-link support
is required for updates. No owner data is overwritten by application refresh.

Verification and actual deployment status are recorded in
[the execution report](../testing/results/cortex/REPORT.md) and [HANDOFF](HANDOFF.md).
