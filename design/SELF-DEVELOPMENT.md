# Development workflow

The source is `code/`. Run npm there. [AGENTS.md](../AGENTS.md) defines the working rules; the [self-development skill](../code/skills/self-development/SKILL.md) supplies the same rules to Augment.

## Building
Read what the change needs, make it, check changed behavior locally, and save a coherent Git commit. Group related work. No routine AI-review chain, full test suite per edit, repeated broad discovery, copied source backups or long reports. Use a focused extra check or second opinion when a concrete concern warrants it.

Select checks for this change, not the previous task's checklist. Reuse unchanged results. Where packaging matters, exercise the affected behavior once in the final package; source checks can guide development but are not another mandatory acceptance stage. An unnumbered rehearsal is optional for a concrete packaging risk, not a required duplicate suite. Terminal changes need the actual affected interaction in a real controlling PTY, not every historical terminal scenario.

Refresh the LAN installer with completed code changes and verify served bytes. Do not rerun broad installer fresh/update/repeat, rollback, dependency or preservation matrices unless those paths changed, a concrete concern calls for them or a concrete change-specific publication risk requires them. Keep normal package integrity/privacy checks. Documentation/workflow-only edits, including the packaged development guide, wait for the next code delivery and do not allocate a build.

## Owner testing
The designated development installations are disposable. Deliver accepted builds through the customer installer and leave feature/model testing to the owner. Report installer refusals/errors; never force-close owner sessions. Do not inspect every file, compare saved databases or protect guest passwords/history. Code recovery uses Git. This exception does not apply to distributed installers or other users' data.

One delivery owner records target readback. The parent reads that evidence and checks any concrete discrepancy instead of repeating the same hashes, downloads or tests. Reuse existing helpers; create a new helper only for a genuine missing capability.

## GitHub release
GitHub main is the authoritative source history; ordinary working checkouts track it. Do not maintain a second independent development history or merge excluded private ancestry. Publish each accepted distributable build as a Linux preview with public patch notes, promoting the exact tested archive. Failed candidates retain their reservations but are not released. Before publishing, select checks from the actual changes and affected integrations; record results and reuse applicable unchanged evidence rather than repeating broad matrices. See [pipeline commands](PIPELINE.md).

Keep live data, credentials, generated installs and private operational records out of Git. Review the actual outgoing changes/history before transmission, even to a private repository. Never overwrite uncommitted work while changing branches or restoring code.

Change docs when usage/design changes. Keep handoff notes short and current. Historical development logs are not active requirements.
Use one short handoff: outcome, commit/build, checks actually run, delivery result and any remaining blocker. Link logs only when useful. Do not copy candidate history or old pending gates into each new handoff.
