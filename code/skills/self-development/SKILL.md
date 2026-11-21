---
name: self-development
description: "Develop Augment with focused edits, Git recovery and checks that fit the change."
---

# Self-development

Use the workspace [AGENTS.md](../../../AGENTS.md) and [workflow](../../../design/SELF-DEVELOPMENT.md) when available. In a runtime-only installation, use the rules here; missing development docs are not a reason to block an ordinary task.

Source/npm live in `code/`; `augment/` is generated. Read relevant code and current notes once. Group related reads and edits. Reuse the running account, environment and known Node/package-tool paths.

## While building
Make the requested change with one writer. Check changed behavior and directly affected parts on the development side with the smallest useful real test. Test-first is optional, useful for recurring bugs or difficult logic. Do not run full tests/typecheck/demo for each edit or require several AI reviews. Fix your own findings while the work is understood.

Use Git commits for source recovery after the baseline. Do not create per-edit backup folders or restore reports. Preserve unrelated/uncommitted work. Update usage/design docs only when behavior changes; a small edit needs a clear commit message, not a report.

## Owner's disposable test installations
Overwrite changed code and run `augment restart`. The owner tests there. Do not run remote startup/feature/browser/model tests, whole-tree comparisons, state inventories or backups. Loss of the designated disposable installations, passwords and history is accepted; do not apply this exception to other users or hosts. Report copy/restart errors without claiming a test passed.

## Numbered releases
Only publish at the owner's request. Run full tests/typecheck/offline demo and test the actual install package at release time. Keep useful existing tests. Installer/update code must protect real users' belongings even though the owner's development hosts are disposable. Check outgoing files/history for secrets and private data before GitHub transmission.

For personality edits, validate required placeholders and limits; use update_soul with augment-core-profiler, update_memory for the notebook and save_skill for procedures. Never describe source edits as installed or tested remotely when they were not.
