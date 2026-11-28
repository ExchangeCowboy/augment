# ChatGPT model selection and token review

`augment config` → OpenAI Subscription retains ChatGPT device-auth login and then
lists the installed Codex runtime's `model/list` catalog. Select a listed number;
the exact `model` request ID is saved, not the picker ID/display name. Blank keeps
the current Codex choice; 0 explicitly removes it and lets Codex choose its default.
If discovery fails, only keeping the existing choice or clearing to default is
offered. A missing old choice is retained on blank, not claimed newly supported.
Catalog availability is not proof of account entitlement or successful inference.
No static model-name list or automatic provider change is introduced.

The saved model already flows through the shared provider factory to each Codex
thread, including compaction, Dream and background skill review. `--model` remains
a per-process override. The terminal status now retains the complete configured
ID when space permits, rather than stripping `gpt-` or labeling default as `auto`.
Narrow terminals still shorten to fit. An unset model is **Codex default**, never
a claim about which backend served a request. Custom/local HTTP routing and model
discovery are unchanged. Existing chats load changed code on normal reopen.

## Accounting and low-risk changes

`/usage` reports the last task's provider-supplied decision/compaction/memory
counts, with uncached input calculated only when input and cached input are both
known and consistent. Cached input is a subset of input, not an extra chargeable
quantity to add. Missing counters stay unknown, never zero or a character-based
token guess. Structured-action corrections are accumulated within a logical call;
they can cause up to three actual requests. A failed correction without counters
previously left the earlier attempt's counts looking complete; retries now
invalidate that stale total. Transport failures are never automatically replayed.
No dollar or subscription-quota estimate is inferred from these counters.

The decision-exhausted flag was moved after the unchanged skill catalog/guidance.
This keeps that stable prefix intact on the final reply-only decision, without
removing any instruction or changing budgets. This is a small cache-opportunity
improvement, **not a measured cache-hit or token saving**. Ordinary intermediate
decisions already share this prefix; identity/catalog edits legitimately change it.

## Review findings and boundaries

- Core harness plus identity, runtime facts, catalog descriptions and enabled tool
  schemas are sent each decision. All identity Markdown remains intact and refreshes
  each decision. No arbitrary caps or instruction stripping were applied.
- Skill catalogs advertise names/descriptions; full guides enter only when loaded.
  Loaded guide evidence is retained/pinned through compaction. Tool actions/results
  and earlier conversation are replayed until working-context compaction; fresh
  launches do not automatically replay old transcripts. Repeated broad reads or
  reloading an unchanged guide therefore incur avoidable history growth. Existing
  efficient-reading guidance already tells the model to reuse available evidence;
  no unverified automatic suppression policy was added.
- Cortex and inbound peer snapshots are bounded, optional reference inputs, outside
  lasting transcript/compaction sources. Retrieval settings were not changed.
- Compaction uses character thresholds, bounded batches and a validated summary;
  those are harness safeguards, not token counts or verified provider windows.
  Background learning and Dream can make additional requests; they were not disabled
  for real owners. Their source/usage paths remain distinct from foreground work.
- Codex creates an ephemeral thread per decision on a reused app-server connection.
  It sends base instructions plus one serialized working conversation, not an
  accumulating hidden Codex conversation. HTTP sends the rendered harness once.
  Tool definitions also shape the strict output schema; removing either copy was
  not justified without provider/model evidence. No thread-persistence redesign.
- Provider caching is service-controlled. Actual cache reuse/uncached cost requires
  provider counters on representative owner work. Offline fixtures prove selection,
  request composition, tool dispatch and unknown-count behavior, not model efficiency.

Live before/after efficiency requires separate representative measurements.
