# Augment v1 · Build 47 — scoped resets and truthful vault outcomes

Linux preview. Build 46 was withheld, not released; its reservation and candidate remain unchanged.

- Adds direct-owner `augment reset memory`, `augment reset identity` and `augment reset all`, with explicit scope confirmation and idle-runtime admission. Memory clears mainmemory, custom skills, Cortex and pending learning reviews; identity restores release defaults. All also removes owned workspace files, WebUI conversation/draft/media/activity, metrics and A2A/teaching history. Credentials, backups and all settings—including configured name/location/onboarding and UI preferences—remain. Memory deliberately retains WebUI state and metrics. Resets refuse external workspace roots/mounts and do not follow symlinks or terminate owners.
- Disables WebUI login by default for new installations and enables Load Skill by default. Updates retain existing login security and explicit disabled reader choices.
- Moves tool-use records and skill-created/updated notices into Activity instead of the main conversation. Activity-only updates do not rebuild chat or change its reading/follow position; notices remain inspectable across reconnect/restart without eviction replay.
- Reports safe actionable background skill-review failures in Activity: failing stage, curated cause/status, recovery action and pending disposition. Verified partial saves remain visible; cancellation and normal idle deferral are not failures.
- Corrects remote vault result composition: a successful mutation followed by a denied confirmation retains its typed reason with outcome `unknown`, not a false `not_applied`. Known pre-effect denials remain `not_applied`; successful confirmation remains verified. Uncertain writes are not automatically replayed.
- Gives both vault interfaces specific argument/private-terminal/cancellation diagnostics, and carries authenticated receiving-policy management denials through the encrypted channel. Existing SSH/HTTP/revision/private-input details and uncertain-outcome safeguards remain. No browser credential-entry feature or permission changes.

Verification scope: focused Linux synthetic-root CLI/admission/SQLite-sidecar checks; actual private-entry PTYs and synthetic authenticated vault/HTTP flows, with unchanged SSH evidence reused; offline native WebUI desktop/mobile layout and event persistence. No owner guest reset, live-model reliability claim, skill-usage telemetry or unrelated backlog work. Existing installer/release authenticity and platform qualification limits remain.

Apache License 2.0; see NOTICE for attribution.
