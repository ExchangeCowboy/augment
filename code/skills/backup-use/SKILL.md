---
name: backup-use
description: Optional Run Command and CLI guide for whole-installation backup, progress and status.
---
# Backup

On the owner's backup request, use Run Command with `{"command":"augment backup"}`. It starts a tracked native CLI process and returns an `id`, not a completed backup. An optional quoted absolute destination selects an owner-approved external parent; omit it for this installation's `backup/` collection. Never invent the final folder name or append shell `&`.

Continue the conversation while it runs. Real progress and terminal outcomes appear in runtime status/Activity. Inspect the original job using Run Command `{"operation":"status","job_id":"<returned id>"}`; `operation:"cancel"` cancels that original tracked process. Only `succeeded` with the verified CLI result means complete. Failure, cancellation, timeout or `unknown` can leave effects; inspect, never automatically relaunch. Busy/recent attempts are refused for 60 seconds. Live capture never suspends terminal chats: concurrent installation changes refuse publication; choose a quiet capture window rather than retrying in a loop.

Run Command must be enabled and existing backup filesystem permissions must permit the installation/destination. Do not enable it or raise permissions automatically. The owner can run `augment backup [destination]` directly even with Run Command disabled. No dedicated backup tool or guide-reading gate exists.

The sensitive backup includes code, dependencies, config, identity, memory, custom content and the encrypted vault/key. External symlinks remain links, not copied targets. Do not open/export backup contents into chat. Restore remains separate, directly owner-confirmed: `augment restore <backup-folder>` stops affected services and requires a fresh chat. No agent approval argument substitutes for that confirmation.
