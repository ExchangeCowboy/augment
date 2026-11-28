# Remember and Dream

## Current local implementation

`mods/remember` owns conversation persistence and retrieval. One
`memory/mainmemory.db` contains original owner/assistant messages, deliberately
privacy-filtered tool evidence, source-backed tidbits, links, Dream source-range
receipts/failure slots, deletion tombstones and optional identity proposals.
SQLite FTS5 indexes raw sources immediately; Dream is not required for recall.
Other operational databases (A2A, daemon, UI locks) are not conversation memory.
Cortex remains authored documentation, automatic reference injection off by default.
Holographic is unchanged and not part of this design.

A running remember mod AND its enabled remember tool are required before the
persistence adapter is obtained. Disabled/missing packages do not import/open
memory storage; normal chat remains in memory, with no old-store or JSON transcript
fallback. Usage metrics under app/metrics are not transcripts. Changing saved
mod/tool settings requires restart. Fresh launches start empty, not transcript replay.
The harness awaits current owner-message recording before the first model decision,
uses the same session identity through transitions/final saves, and never accepts
identity/scope/current-message authorization from model arguments.

## Typed identifiers and schema-2 database boundary

Messages use persisted `m-<number>` IDs; conversations use `c-<number>`. Search
sources explicitly include `message_id` and `conversation_id`; tidbits retain
their own IDs and point at messages. Database-wide monotonic counters never
recycle committed IDs after deletion, including whole-conversation deletion.
Harness session handles remain internal persistence keys, not public recall
references. Current-owner authority, Dream batches/quotes/receipts, corrections,
forget and managed identity proposals all use the actual persisted message IDs.
`all(message ID)` refuses with its actual conversation ID and suggested calls;
`more` requires a message ID. No operation is silently changed or legacy
reference translated. Scope checks still apply before exposing a conversation.

Schema 2 is intentionally breaking. Incompatible existing mainmemory.db fails
clearly and is preserved unchanged. An explicit owner move/removal is needed to
start a new database; there is no migration, mapping or automatic erase. That
reset does not require deleting identity/user.md or confirmed config timezone.

## One public conversation recall tool

- `remember(action="search", query=...)`: lexical source and tidbit lookup without
  another model call. Compact excerpts retain attribution, dates, qualifiers,
  references, correction/reversal history and relation notices. Lexical search is
  not guaranteed semantic/paraphrase recall. Missing results do not prove absence.
- `more(reference="m-1")`: surrounding original message/exchange, explicit boundaries.
- `all(reference="c-1", cursor=...)`: all retained conversation messages in stable order at a
  fixed end-message snapshot; oversized messages are chunked with character
  offsets and continuation. Append does not enlarge an existing cursor snapshot.
- `correct(reference=<source-or-tidbit>)`: links the explicitly corrective current
  owner message, without inventing replacement prose. Idempotent, history retained.
  `reverse=<relation-id>` reverses only that selected scoped relationship.
- `forget(reference=..., scope="source"|"session")`: preview exact affected source
  IDs and consequences; call again with its receipt to execute. The current owner
  message must explicitly request deletion and name that exact reference. Source
  text from retrieved history cannot authorize it. Ambiguous requests fail closed.

Forget removes selected originals/FTS, every associated tidbit including multi-source
claims, links and owner Dream/proposal payloads/receipts. Content-free ID tombstones
block stale saves/retries and restart resurrection. Applied managed identity proposals
are restored before their undo material is erased; changed owner files cause refusal.
This deliberately clears all owner Dream work/proposals, not just one candidate cache.
Loaded/model context and external backups cannot be recalled; subsequent persistence
honors tombstones. SQLite/FTS secure-delete is enabled, not a disk/backup erasure claim.

Tool arguments/results are not copied indiscriminately: durable tool rows retain
name, success and an explicit omitted-payload marker; structured tool requests are
omitted. Obvious credential-bearing message fragments are filtered. This is not
perfect secret recognition: do not send credentials in chat. Hidden reasoning is not
captured. An assistant claim never becomes owner corroboration by repetition.

## Dream: bounded organization, not a second memory store

`/dream` or `augment dream` scans fixed source-range snapshots. Stable batch/slot
IDs and transactions save valid candidates and explicit invalid-item failures.
Source IDs/quotes/roles are checked against the exact delivered range. This proves
provenance, not semantic entailment. Exact duplicate keys include subject, scope,
attribution, epistemic type and temporal qualifier; supporting source links are added
without rewriting history. Related links are nonauthoritative; change/disagreement/
exception/supersession classifications stay unresolved rather than latest-wins.

One extraction request and at most one focused failed-slot repair; a malformed whole
envelope commits no candidates and receives one retry. Successful slots are never
regenerated on resume. Source scan coverage and successful indexing are separate:
partial/failed batches remain in model-free Dream reports. Empty extraction is
`empty-unverified`, not proof of completeness. No raw source is made inaccessible.
`/dream <id>` resumes a retained receipt; exhausted failures remain visible.
`/dream retry <id>` explicitly unlocks failed work for one focused retry, then run
`/dream <id>`. `dream` tool only reports work; it is not another recall interface.
No background inference is scheduled by default. Existing scheduling scripts require
explicit owner invocation; selected provider, timeout and finite retries still apply.

## Optional user and soul sections

In `config/remember.toml`, independent `user_updates` and `soul_updates` default false.
`automatic_updates` defaults false (review); true is explicit owner opt-in. An owner
must first create exactly one section in each selected file:

```markdown
<!-- remember:managed:start -->
<!-- remember:managed:end -->
```

Only that section can change. Source-backed proposals retain before/after/source IDs
in the same DB. `/dream review`, `/dream apply <id>`, `/dream undo <id>` (also native
`augment dream ...`) are owner-local administration, not model tools. Soul proposals
require augment-core-profiler; nonempty/unlimited-length soul policy remains. Bounded
proposal input can refuse an oversized file without imposing a global soul cap.
Compare-before-publication/undo guards preserve newer owner edits. No owner override,
permission or tool-policy edits are supported. Handled validation failure does not
publish changes; SQLite plus identity file publication is not crash-atomic.

## Token economy and validation boundaries

`token_mode="economy"` is default; `unlimited` removes discretionary saving caps,
not paging, provider limits, cancellation, request timeouts or finite retries. No
provider is silently replaced and no hosted fallback exists. Whole serialized tool
responses use a labeled conservative UTF-8-byte/3 estimate, not tokenizer counts.
Economy targets: 5 hits/~1200 estimated tokens, more ~2000, all page ~4000. Required
warnings/provenance are never silently clipped; fewer complete hits or explicit
budget failure is preferred. Dream uses bounded source/range inputs and a conservative
~800-token estimated output budget; the deterministic shortlist also fits its input
bound. These are uncalibrated plumbing defaults, not measured quality promises.

Fresh installs ship no old notebook/stores/tools. There is no legacy migration layer.
Native updater/local preservation refuse legacy memory before touching it and require
explicit owner-managed fresh installation. They do not silently delete real-user data.
Owner-authorized disposable guest resets are separate operator actions.

Deterministic fixture/provider tests establish persistence, enablement, receipts,
correction/forget and packaging plumbing only. Live-model quality requires separate acceptance,
paraphrase retrieval, extraction accuracy, invocation reliability and latency testing.
