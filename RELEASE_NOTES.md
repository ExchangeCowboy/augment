# The Memory Stack update

Linux preview combining a memory/Dream rewrite with Memory Map.

## Build58 corrections

- Read HTTP completions as a stream, retain final usage counters, and stop excessive periodic action output before it becomes a tool call. Interrupted or incomplete responses never dispatch or automatically replay an action. This is recovery from runaway output, not a claim to cure model internals; exceptionally repetitive intentional literal output can also trigger the guard.
- Show safe, cause-specific WebUI failures instead of the generic provider-setup banner. Preserve prior completed actions and report uncertainty rather than implying they were undone.
- Remove implicit two-minute generation cutoffs for HTTP and Codex. Owner Stop, shutdown, explicit job timeouts and bounded connection/handshake operations remain.
- Ship the approved generic working-partner identity automatically for new Augments. Normal updates refresh the exact recognized old stock identity while preserving managed clock/access/name blocks and leaving custom identity untouched.

## Memory and Dream

- Automatically bring core memories, unfinished work and relevant past context into conversations. Recall uses the current message and ongoing conversation, not only an explicit remember request.
- Capture clear memory requests, corrections, decisions and commitments as source-linked working notes. Dream reviews their meaning before treating them as durable knowledge; reviewed and resolved notes retain their rationale.
- Maintain `memory/corememory.md` and `memory/unfinished.md` as Augment-owned foreground memory. Core memory carries important behavior, useful context and the reasons behind it; unfinished work remains visible until resolved.
- Replace extraction-only Dream with a resumable tool-using workflow through HTTP and Codex providers. Review whole exchanges, gather more context, maintain memories and Cortex, reflect on outcomes, and save continuation state.
- Connect core reminders, searchable facts, Cortex documents and original conversations. Search Cortex before updating an existing document or creating one. Preserve decisions, reasons, scope, exceptions, changes and disagreements.
- Distinguish enduring importance, current relevance, currency and support when selecting facts. Frequency remains a separate evidence count rather than a reason to forget rarely used but important information.
- Recover from ordinary Cortex edits through explicit current-revision reconciliation while retaining outside changes and source-dependent forgetting behavior.

## Memory Map

- Add an optional WebUI dock widget and standalone visualization at `/mem-map/` on the existing WebUI.
- Display real memory inventory as a rotating accent-colored web, with stable positions, dim date-connected session/database layers and brighter foreground/document layers. Different memory types overlap without cross-layer edges; memory Markdown lines are individual points.
- Animate decorative search pulses, share the existing appearance settings, pause hidden views and support reduced motion. The standalone view has no labels, counters or promotional text.
- Use batched WebGL rendering with adaptive backing resolution and a Canvas2D fallback. Dense synthetic GPU qualification retained all points and connections at full resolution; software-only renderers can remain substantially slower.

Verified with isolated synthetic memory, native tool/provider fixtures and real browser rendering. This does not establish live-model semantic quality or performance on every device. Existing user configuration is not reset by these source changes.

Apache License 2.0; see NOTICE for attribution.
