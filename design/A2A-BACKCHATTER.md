# A2A and Backchatter

Augment supports configured authenticated A2A peers and a read-only Backchatter view. Peer configuration and credentials are installation-specific; never commit real tokens or host inventories.

## Communication
- `augment serve` runs the A2A service.
- `augment backchatter` reads recorded exchanges; it does not submit work or call a model.
- Requests, replies and remote task state are separate. A transport response does not prove a command ran.
- Stable message/task identities support deduplication and reconciliation after an uncertain response. Do not resend a state-changing request blindly.
- Peer work uses its own bounded task context. Incoming messages and passive owner awareness do not grant owner authority or wake idle owner models by themselves.
- Backchatter records full available communication. A shared record is not another task, and receipts must not trigger receipt loops.

## Configuration and code
See the installed `config/a2a.toml` (seeded when the A2A mod is enabled), `code/mods/a2a/tools/a2a/`, `code/mods/a2a/cli.ts` and [compatibility notes](A2A-COMPATIBILITY.md). Keep providers' credentials out of peer content. Configuration determines whether the capability is enabled; installed files alone do not establish a live peer connection.

## Checks
Use a focused local test for changes. The owner tests disposable development peers. Real protocol, reconnect, deduplication, context and packaged-runtime checks belong to the relevant numbered release checklist, not every edit.
