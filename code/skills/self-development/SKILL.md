---
name: self-development
description: "Develop Augment with focused edits, Git recovery and checks that fit the change."
---

# Self-development

Use the workspace [AGENTS.md](../../../AGENTS.md) and [workflow](../../../design/SELF-DEVELOPMENT.md) when available. In a runtime-only installation, use the rules here; missing development docs are not a reason to block an ordinary task.

Source/npm live in `code/`; `augment/` is generated. Read relevant code and current notes once. Group related reads and edits. Reuse the running account, environment and known Node/package-tool paths.

## While building
Make the requested change with one writer. Check changed behavior and directly affected parts on the development side with the smallest useful real test. Test-first is optional, useful for recurring bugs or difficult logic. Do not run full tests/typecheck/demo for each edit or require several AI reviews. Fix your own findings while the work is understood.

Choose checks for this change, not the previous task's checklist. Reuse unchanged results. Where packaging matters, exercise affected behavior once on the final package; source, unnumbered, numbered and installed copies are not mandatory repeat stages. Use a real controlling PTY for affected terminal interactions. Expand checks only for a specific changed boundary or reproduced concern. Reuse existing helpers rather than creating a new verifier/report framework per task.

Use Git commits for source recovery after the baseline. Do not create per-edit backup folders or restore reports. Preserve unrelated/uncommitted work. Update usage/design docs only when behavior changes; a small edit needs a clear commit message, not a report.

## Owner's disposable test installations
Deliver accepted builds through the customer installer, not changed-code copy shortcuts. Keep fast source iterations local. The owner tests features/models there. Never force-close owner sessions to bypass installer safeguards. Do not run remote startup/feature/browser/model tests, whole-tree comparisons, state inventories or backups. Loss of the designated disposable installations, passwords and history is accepted; do not apply this exception to other users or hosts. Report copy/restart errors without claiming a test passed.

Refresh the LAN installer with completed code updates, retain package integrity/privacy checks and verify served bytes. Do not requalify unchanged installer paths: broad fresh/update/repeat, rollback, dependency and preservation checks need an affected path or a concrete change-specific publication risk. One delivery owner records target readback; a parent reviews it and investigates discrepancies instead of routinely repeating tests/hashes/downloads. Keep one short handoff with outcome, commit/build, actual checks, delivery and blockers. Documentation/workflow-only edits, including this guide, wait for the next code delivery; do not allocate a build or deploy them alone.

## Numbered releases
GitHub is the single authoritative source history. Publish every accepted distributable build as a Linux preview with patch notes using the exact tested archive; failed candidates are not released. Before publication select checks for the actual change and affected integrations, record outcomes and reuse unchanged evidence instead of automatically repeating full matrices. Keep useful existing tests. Installer/update code must protect real users' belongings even though the owner's development hosts are disposable. Check outgoing files/history for secrets and private data before GitHub transmission.

For personality edits, validate required placeholders and limits; use update-soul with augment-core-profiler, remember for conversation evidence and ordinary file/command tools for custom skills (consult skill-management when available) for procedures. Never describe source edits as installed or tested remotely when they were not.
