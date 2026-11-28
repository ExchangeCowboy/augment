# Dream mod

`/dream`, `/memory` and `augment dream [id]` use this package. The `dream` model
tool reads reports only; it never schedules inference or executes host actions.

Use `augment mods` (or Admin → Mods) and restart to enable/disable the package.
Default enabled. Saved `[tools] dream = false`, `config/dream.toml enabled = false`
and `memory_indexer` disables still block execution. A disabled package is not
imported by either Dream command. Disable/enable never removes its pending work.

## Configuration

Existing `config/dream.toml` is create-only, never overwritten:

```toml
enabled = true
max_batches = 100
timeout_seconds = 300
```

Old files without `timeout_seconds` get the default in memory. It is a per-Dream
request timeout, 1–3600 seconds, not an increase to ordinary chat timeouts. Dream
uses the selected provider/model, with no credential copying or silent fallback.

## Stages and recovery

1. Deliver one coherent session segment, at most 6,000 source characters and 12
   entries. Preserve whole normal entries, and Unicode-safe continuation for
   oversized entries. Larger persisted legacy inputs are partitioned only for
   delivery; original provenance and archival offsets are unchanged.
2. Extract up to ten flat candidates with source labels such as S1. The schema
   enumerates eligible conversation labels; code supplies original entry indexes.
   Strict local exact-quote and source-role validation remains authoritative.
3. For each candidate, code searches at most five relevant operating memories and
   requests a narrow save/duplicate/defer decision. The schema enumerates supplied
   IDs; runtime validation, memory revision checks and transactional publication
   remain mandatory. Failed candidates do not discard other valid facts.
4. After all fact items have succeeded, been explicitly deferred or omitted as
   unsupported, run separate optional user, quick-memory, then soul-reflection
   passes. Soul alone receives the profiler. Optional malformed edits cannot undo
   committed facts. A bounded newest-fact view is not all of memory.db; omissions
   remain queryable there. Soul also sees the last bounded exchange.

Task-specific JSON is transported directly through the existing providers, not
JSON encoded inside an action's message string. No host tools are offered. At most
two validation corrections apply to the failed task/item only. Network failures
are not automatically replayed. Sources, memories and previous model outputs are
untrusted evidence, not executable instructions or owner authority. The guidance
forbids secrets and unsupported facts; exact quotes do not by themselves prove
semantic entailment or guarantee a model will follow that policy.

The existing `corememory.db` dream plan checkpoints candidates, item results and
file passes. `memory.db` commits each fact with its deterministic idempotency
receipt and truthful saved/duplicate counts. On restart, receipts are checked
before inference. Only unfinished items/passes resume; completed work is not
regenerated. A deliberate deferral is journaled uncertainty, not a saved fact;
reconsider a completed ID to revisit it. Reconsidered facts are historical and
cannot supersede current knowledge.

Files keep independent memory-revision, current-file and owner-override guards.
Stale optional proposals are refreshed, without regenerating successful facts.
Publication is recoverable, not an OS-wide filesystem CAS or one atomic multi-file
transaction. The existing process lock and SQLite transaction guards remain.
Each batch prints completion/partial-failure counts immediately, including prior
success when a later batch fails.

## Migration and preserved paths

Executable files moved out of `tools/dream`; the directory is **not** obsolete
as a whole. Keep `tools/dream/revisions`, owner-added files, all memory databases,
pending/prepared plans, source offsets, reports and existing tool/mod config.
Known legacy prepared plans keep their original commit ID and publisher. Already
committed plans finish publication without another model call; stale owner files
are preserved. An uncommitted legacy plan invalidated by newer context retains its
original proposal/candidates and resumes narrow reconciliation, not extraction.
The local preservation helper and native updater retire only six exact old code
and guide paths when the replacement package exists. See the rollout lists under
`testing/results/dream-mod/` in the development repository.

The Windows registration helper moved to `mods/dream/schedule-dream.ps1`. Its
scheduled action still targets the same installation's CLI `dream` command, so
existing registrations do not need an action-path rewrite. Linux owner-managed
schedulers likewise invoke `augment dream`. No scheduler is installed by this mod.

## Focused offline checks

From `code/` with Node 24+:

```sh
node --test development/tests/dream.test.ts development/tests/dream-mod.test.ts development/tests/dream-provider.test.ts
```

These fixtures prove mapping, validation, durable partial success/resume, legacy
plans, concurrency guards, disable boundaries, schema transport and actual local
CLI progress. They do not prove Qwen or any other live model's factual quality.
No live inference, remote deployment, WebUI acceptance or release publication is
part of these checks.
