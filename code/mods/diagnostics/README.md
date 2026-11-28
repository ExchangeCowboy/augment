# Diagnostics mod

Diagnostics is a stock, restart-only mod and is off by default. When enabled it records bounded JSONL metadata under `diagnostics/` in the selected Augment data directory. Use:

```text
augment diagnostics status
augment diagnostics report
augment diagnostics recent
```

Enable it by setting `diagnostics = true` in the existing `[mods]` table in `config/mods.toml`, then run `augment restart` for managed services and reopen interactive chats. Disabling it also requires a restart. A disabled package is not imported, creates no diagnostics files, and starts no sampler.

The recorder stores correlation IDs, phases, durations, character and entry counts, reported token counts, status codes, process memory, event-loop delay, outstanding work, and sanitized error categories/fingerprints with bounded basename-only stack frames. It never records prompts, responses, history text, tool arguments or results, credentials, environment values, raw exception/provider payloads, or identity/memory contents. Codex token fields remain `null` when Codex does not report them; character measures are not token estimates.

Each process uses its own active marker. A later process labels a prior marker interrupted only when that marker's PID/process-start identity is no longer live; concurrently running Augment processes are left alone. Logs rotate at 2 MiB per segment. Retention keeps up to 20 closed segments/20 MiB plus one current segment per active process, and up to 20 interrupted markers. Active logs are never evicted by another process. Retention runs on startup, rotation and clean exit; simultaneous cleanup can defer pruning until the next pass. The report selects the most recent retained failed/interrupted run even after a healthy restart, while recent shows the newest run. Writes are append-only during a run and periodically synced, but the last few non-error records may still be absent after power loss or kernel/filesystem failure. Recorder failures are swallowed and cannot make model or tool work fail.

