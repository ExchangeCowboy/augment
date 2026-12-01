# Password vault Lite

An optional, default-off alternative to the original Password vault mod. Both use the same encrypted `password-vault` store, revisions, tombstones, sessions and SSH pins. No format migration, copied credentials, model-based switching or automatic change to owner choices. The original interface remains available, including HTTP and teaching; Lite adds no HTTP or teaching adapter.

Enable only one interface. `augment mods` saves an atomic full selection; Admin requires disabling the old interface before enabling the other. Restart to apply. Conflicting manually edited selections leave both vault interfaces inactive with an error while other mods remain usable. Disable one to repair; no silent preference or choice rewrite.

## Structured tools

These are JSON fields, not a custom text parser. Closed objects reject additional fields.

- `vault-add`: required `type:"ssh"`, `friendlyname` (1–200 characters), bare IP/DNS `host` (1–253), integer `port` (1–65535). Example: `{"type":"ssh","friendlyname":"Fixture","host":"fixture.invalid","port":22}`. The private terminal username/password form opens only after validation. No username/password/id/revision arguments. Missing terminal and cancellation report no save; no chat fallback. The existing store allocates the ID. Returns metadata, `{id,revision}` reference and exact readback.
- `vault-find`: optional nonempty `query` (up to 2048), `friendlyname` (200), `target` (2048), `username` (512). Empty object lists all metadata. Query is a case-insensitive literal substring across title/target/username; exact filters combine with AND. Returns complete matching metadata and references, `total`, and `status:"none"|"one"|"many"`. Stable code-point sort by title, target, username, ID. No fuzzy winner, selection token, cursor or row number.
- `vault-delete`: required `reference:{id,revision}`. ID is a nonempty string up to 256, including existing taught IDs; revision is a positive safe integer. No query/bulk/latest arguments. Example: `{"reference":{"id":"copy-from-find","revision":1}}`. Requires exact current revision and verifies that exact ID's removal receipt/tombstone. Conflict is not permission to refresh and delete. Deletion is local, not external-account/session/copy revocation.
- `vault-ssh-exec`: required `reference` and `command` (1–16000), optional integer `timeout_ms` (1–120000; default 30000). Reuses the existing password-only SSH runtime, run-command enablement, required skill and access safeguards. First use pins a new key; changed keys reject before authentication. Passwords and their existing encoded forms are redacted from command output. Timeout/disconnect/cancellation can leave uncertain remote effects; never automatically replay.
- `vault-ssh-reset`: required `reference`, `old_fingerprint`, `new_fingerprint` copied from a mismatch (`SHA256:` plus 43 base64 characters). Reuses the existing owner-local private confirmation, re-probe/race checks and exact credential/pin deletion. No approval argument. Other entries remain, but the endpoint's shared pin is removed. Add a replacement privately afterward.

## Feedback and evaluation

Invalid handler calls and recognized Lite provider/schema rejections identify expected/missing/wrong fields, full accepted syntax and a synthetic example, with explicit no-change versus unknown effects. Feedback contains schema paths/expectations, never rejected values; unexpected field names are not echoed unless part of the fixed vocabulary. Provider corrections receive this feedback before retry, and existing diagnostics retain its safe schema explanation. Ordinary successful-dispatch arguments/results remain in native Agent history, enabling call-progression investigation without a second journal.

No Lite semantic turn breaker or new decision/time cap is imposed. Existing general decision budget, provider malformed-response correction policy and user interruption remain. Long handler-error sequences can recover without weakening exact revision checks. Unknown post-mutation/readback failures must be inspected rather than replayed.

Synthetic offline provider fixtures prove plumbing, private-form boundaries and real SSH behavior, not live model reliability or instruction learning. Those claims require actual live-model trials under the owner's selected provider.
