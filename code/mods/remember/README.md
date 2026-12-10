# Working memory

`MemoryStack` in `stack.ts` keeps source-linked working state in the existing
`mainmemory.db`. It does not create another retrieval index or treat working
interpretations as crystallized facts.

- `read` / revision-checked `write` maintain `core` and `unfinished` views. Their
  Markdown projections are `memory/corememory.md` and `memory/unfinished.md`.
  Core begins with the Augment-maintenance notice. The notice describes prose
  ownership, not an OS permission lock. Tell Augment what to change.
- `revisions` preserves earlier view contents and original source IDs. Normal
  updates do not erase the original exchange. Source corrections accompany
  recalled views and notes; they do not silently replace what was said.
- `note` / `notes` capture explicitly typed tentative thoughts, remember requests,
  corrections, decisions, commitments and outcomes with source evidence. These
  are working notes, not automatically accepted owner beliefs or facts.
- `workspace` / revision-checked `checkpoint` persist Dream's source references,
  interpretations, related records/documents, questions, completed progress and
  next continuation, separately from conversational notes.
- `pending` returns intact user-led exchanges; `acknowledge` records reviewed
  source IDs. Consumers must fit meaningful work into their real provider window,
  saving continuation when necessary, rather than chopping arbitrary characters.

Markdown is a recoverable projection of committed database state. A read repairs
an absent/outdated projection. Database revisions remain authoritative; don't
edit the projection directly. Symlink/nonregular projections are refused. The
API scopes records and source validation together; non-owner scopes do not
publish owner Markdown. Explicit source forgetting invalidates dependent state,
including dependent historical revisions, so forgotten words do not survive in
working notes, workspace or projected foreground memory. Unrelated records stay.

The Remember mod's preturn hook supplies core and unfinished evidence before a
model chooses any tool. That evidence is disposable, not a new transcript source
or new authority. Disabled Remember does not open the stack. The existing mod
preturn context-size boundary still applies and failures report unavailability,
not absence.

The native Remember tool now exposes `read`/`write` (core or unfinished),
`note`/`notes`, and `workspace`/`checkpoint`, with explicit revisions and original
source IDs. A foreground note binds to the harness's current recorded owner input,
not a model-supplied owner identity. Straightforward anchored remember requests,
corrections, settled decisions and commitments are immediately captured as pending
working notes; ambiguous language remains for model interpretation. Original
WHAT/WHY/scope/exceptions remain intact and casual/quoted/hypothetical discussion
is not automatically promoted. Exact referenced corrections follow old sources;
ambiguous targets require explicit model linking with the existing correct action.

Automatic recall now uses separate latest-message, recent-conversation and early
project-anchor lexical cues, without a query-generation model call. It reuses
canonical source/fact FTS and attaches relevant working notes before any tool
choice. Cortex uses the same contextual cues and existing document search.
New default Cortex settings enable automatic reference; an existing saved false
choice remains respected, as do disabled mods/tools. Tool/action/peer snapshot
payloads are excluded as retrieval cues. Retrieved evidence remains disposable
across compaction and never becomes fresh source testimony. Recall excerpts/counts
are compact, with whole-result omission and partial disclosure at the existing
preturn boundary; full sources and notes stay available through explicit tools.

Dream now maintains source-bound Cortex publications, reminder/document/fact
links, structured fact profiles and explicit reconciliation relationships. Native
search exposes document links, profiles and both directions of belief changes.
Core/unfinished reads expose reminder links. Explicit forget removes affected
publications/revisions and relationships while preserving unrelated records.
See the Dream mod README for publication recovery and selection policy. Memory
Map integration remains separate. No reset/export is needed for these additive
working-state records. Future incompatible memory formats must declare their own
export/reset boundary and must not silently delete general-user belongings.
