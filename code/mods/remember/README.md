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

This is the working-state dependency slice. Model-facing maintenance operations,
automatic contextual retrieval, positive tool-using Dream, semantic reconciliation,
Cortex linking/reflection and Memory Map integration follow separately; this API
alone does not claim those behaviors.
