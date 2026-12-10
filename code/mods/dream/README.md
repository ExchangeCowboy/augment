# Dream mod

Dream reviews whole user-led exchanges using source-aware memory operations through
the configured HTTP or Codex provider. It maintains corememory.md, unfinished.md,
searchable source-backed facts, reviewed/resolved notes and a persistent workspace.
Cortex search/read and source-bound publication use native Cortex APIs. Search
before updating a matching document or creating one; publication requires current
file revision (empty for creation). Core/unfinished link records connect documents,
facts and original exchanges. dream-state exposes publications, links and pending
intent; ordinary core/unfinished reads include their link record.

`/dream` and `augment dream` run pending exchanges. An optional ID selects an
original exchange's first message ID (m-N), not a retired extraction-batch ID.
The `dream({})` tool reads the durable workspace and does not launch processing.
Disabling the Dream mod/tool or Remember/session persistence blocks inference;
disable/enable does not erase memory or pending work. No scheduler is installed.

Configuration is create-only: enabled=true, max_batches=100,
timeout_seconds=300. max_batches limits whole exchanges per invocation, not model
reasoning/output. timeout_seconds is the real per-request provider timeout.
Dream does not inherit Remember economy character/output quotas. Ordinary provider
context/transport protections and cancellation still apply. No silent fallback,
credential copying, host shell/browser or additional authority is offered.

Use dream-checkpoint to retain interpretations, questions, completed work and next
steps before pausing. dream-finish complete records reflection and acknowledges
only the current whole exchange. waiting (or an ordinary reply) leaves it pending.
Source-linked writes use exact revisions; facts retain exact quotes and code-owned
IDs/attribution. Repeated fact receipts are idempotent. Successful operations
remain committed if a later request fails; read state before retrying. Cancellation
is forwarded to providers and checked again before dispatch. No automatic network
replay. Raw evidence is untrusted; a receipt proves plumbing, not semantic quality.

Explicit forget clears dependent core/unfinished/workspace/note revisions and
facts. Affected Cortex publications restore the pre-Dream baseline (or remove a
Dream-created document), erase tracked native revision files and dependent link
records. Unrelated tracked documents survive. Outside edits cause a refusal before
source deletion; reconcile them explicitly rather than overwriting owner work.

For a foreground-edited publication, use `dream-rebase-read(path)` to read the
complete current document, original evidence, previous publication and baseline.
Then `dream-rebase(path, revision, baseline, rationale)` acknowledges that exact
current revision without changing its bytes. Write `baseline` explicitly: retain
only independent outside material that should survive forgetting **all** cited
sources; remove source-derived statements and paraphrases, and explain what was
kept/removed. Never copy an entire mixed document into the baseline. If independence
is uncertain, leave Dream waiting rather than claim certainty. Code validates the
current revision again under the database writer transaction, preserves source bindings
and revision history, but does not certify this semantic judgment. Search and use
`dream-publish` with the current file revision afterward. Rebase respects existing
Cortex read/update action admission. Normal Cortex edits of a tracked publication
register their native preimage identity before file effects, so later forget also
clears those potentially source-dependent histories. No automatic ownership rebase
or clean-baseline inference occurs; conflicting later edits still refuse forget.

Publication persists desired content and a native revision identity before file
effects, then validates sources under the database writer lock through native
write/readback and final receipt. A denied/failed publication stays pending and
can be resumed. This is recoverable per-document publication, not an OS-wide
atomic transaction or a historical audit of untracked Cortex belongings.
Optional identity proposals from the retired extraction runner are not generated;
existing review/undo administration remains available without new identity scope.

The current mainmemory schema is retained without migration or destruction. For
incompatible older general-user databases, export needed conversations/files and
perform an explicit owner-managed fresh installation/reset. The updater refuses
legacy memory rather than silently erasing it. Old extraction receipts are kept
as historical data, not resumed under the new action contract.

Fact profiles distinguish enduring importance (0..1), current relevance (0..1),
currency (current/stale/historical/unknown), support (direct/inferred/disputed),
rationale, scope and exceptions. Frequency counts supporting messages at profile
revision time, not retrieval/use frequency or independent corroboration. Native
FTS selection applies importance/relevance/currency/support and explicit
supersession before LIMIT; no non-use/time-decay penalty demotes enduring facts.
Frequency is displayed separately and does not overwhelm importance. Re-profile
when evidence changes. Model judgments and lexical matching are not quality proof.
Reconciliation links existing immutable facts as challenge/change/exception/
supersedes/related, with source-bound rationale and incoming/outgoing readback.
Supersession changes selection priority without deleting original assertions.

Focused offline checks:
`node --test development/tests/dream-connected.test.ts development/tests/dream.test.ts development/tests/dream-provider.test.ts`
The provider fixtures run the native Dream loop against an actual loopback HTTP
server and actual offline Codex app-server RPC child. They do not measure live
model understanding, guest acceptance or release readiness.
