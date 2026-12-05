---
name: dream-use
description: Read Dream reports without confusing processing receipts with completeness.
---
## Purpose and invocation
Call `dream({})` to read recent Dream reports and unfinished batch IDs. No arguments are accepted. This model tool does not start daily processing. The owner uses `/dream` or `augment dream`; `/dream <id>` reconsiders a named batch.

## Results and interpretation
Inspect report outcomes, attempts and unresolved work. Source coverage or an indexed receipt is not proof of semantic completeness or model comprehension. Original conversations remain searchable with remember (load remember-use first). Do not invent batch IDs or claims from reports.

## Recovery and limits
Dream needs enabled Remember/session persistence. A disabled reader or missing guide blocks this explicit tool call; do not auto-enable capabilities. Disabling Dream also disables its commands and nightly processing. Malformed/provider-failed batches retain raw sources and bounded retry state; report unresolved work instead of repeatedly replaying it. Background/internal processing is separate from model tool dispatch and does not require this usage load.
