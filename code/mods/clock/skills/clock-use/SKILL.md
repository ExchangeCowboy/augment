---
name: clock-use
description: Sample real time and maintain explicitly confirmed user timezone settings.
---
## Purpose
Use clock for a fresh sampled machine-local time; do not infer the user's zone from the machine. Each successful action also refreshes the labeled sampled-time block in identity/augment.md; this is not a ticking clock and never changes OS timezone.

## Arguments and results
- `{}` or `{"action":"sample"}` returns sampled_epoch_ms, machine local/timezone and confirmed user local/timezone when available.
- `{"action":"resolve_zip","zip":"90210"}` returns candidates from an offline historical US ZIP database and requires_confirmation. Always ask the user to confirm/correct the IANA zone, including when there is one candidate.
- Only after explicit confirmation: `{"action":"save_user_timezone","zip":"90210","timezone":"America/Los_Angeles","confirmed":true}` writes config/augment.toml [user_timezone]. It may relocate an exact old confirmed profile block. Preserve all unrelated identity/config content.

## Recovery and limits
Unresolved/ambiguous/stale ZIP proposals require clarification, not guessing. ZIP is five digits; zone must be valid IANA. Missing files, conflicting confirmed settings, malformed markers or concurrent edits stop the operation. Preserve files and report the conflict; do not erase markers or change permissions to force success.

Each action consumes only its documented active fields. Other declared action fields are ignored, even if populated; unknown fields/actions are rejected. This does not supply confirmation, current-owner authorization, a permit, or a current revision.
