# Augment v1 — interface context, Vault, defaults and backup

Linux preview with four selected improvements:

- Runtime request context identifies the actual communication surface, including distinct TUI and WebUI labels. User prose and saved identity do not select that label or grant permissions.
- One **Vault** mod (`vault`) retains the current five-action combined API: add, find, delete, SSH execution and owner-confirmed SSH reset. The former regular/full HTTP, update and peer-transfer interface is retired, not merged into a broader API. Encrypted records of every existing type, keys, SSH pins and revisions remain intact. Old explicit enablement migrates deterministically; owner settings and custom content are retained.
- Fresh-install enabled mods are exactly clock, cortex, diagnostics, dream, edit-file, load-skill, vault, remember, skill-management, run-command, update-soul, update-user and web. Other selectable stock mods default disabled. Existing explicit choices survive ordinary initialization and updates, except the intentional Vault-ID migration. No other general settings defaults change.
- Wrapped retained TUI history and host-native scrollback preserve styling rather than stripping colors. Earlier-reading anchors, drafts, resize and terminal attributes remain functional.
- Backup uses the existing Run Command process runner and the same native CLI/Python engine, not a dedicated model-facing backup tool. A backup requested during a turn is queued until the frontend's safe persistence boundary. Tracked job IDs, real progress, status/cancel and truthful terminal outcomes let conversation continue while work runs. Live capture does not suspend terminal chats: concurrent source mutations refuse publication without automatic retry. SQLite snapshots retain committed WAL data. Restore remains directly owner-confirmed and separate.

Source qualification uses isolated stock/synthetic data, deterministic offline providers, native WebUI requests and controlling PTYs. It does not establish live-model performance or Windows acceptance. Exact-package qualification, publication and delivery are separate gates; no delivery is implied by this source note.

Apache License 2.0; see NOTICE for attribution.
