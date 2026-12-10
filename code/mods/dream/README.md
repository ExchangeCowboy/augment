# Dream mod

Dream reviews whole user-led exchanges using source-aware memory operations through
the configured HTTP or Codex provider. It maintains corememory.md, unfinished.md,
searchable source-backed facts, reviewed/resolved notes and a persistent workspace.
It can search/read Cortex; reference publication and richer belief reconciliation
are not yet implemented in this runner. Needed Cortex changes remain explicitly
unfinished, never reported as saved.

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
facts. Cortex writes are deliberately unavailable until equivalent dependency
tracking and forget cleanup cover active documents and their historical revisions.
Optional identity proposals from the retired extraction runner are not generated;
existing review/undo administration remains available without new identity scope.

The current mainmemory schema is retained without migration or destruction. For
incompatible older general-user databases, export needed conversations/files and
perform an explicit owner-managed fresh installation/reset. The updater refuses
legacy memory rather than silently erasing it. Old extraction receipts are kept
as historical data, not resumed under the new action contract.

Focused offline checks:
`node --test development/tests/dream.test.ts development/tests/dream-provider.test.ts development/tests/dream-mod.test.ts`
The provider fixtures run the native Dream loop against an actual loopback HTTP
server and actual offline Codex app-server RPC child. They do not measure live
model understanding, guest acceptance or release readiness.
