# Development workflow

The source is `code/`. Run npm there. [AGENTS.md](../AGENTS.md) defines the working rules; the [self-development skill](../code/skills/self-development/SKILL.md) supplies the same rules to Augment.

## Building
Read what the change needs, make it, check changed behavior locally, and save a coherent Git commit. Group related work. No routine AI-review chain, full test suite per edit, repeated broad discovery, copied source backups or long reports. Use a focused extra check or second opinion when a concrete concern warrants it.

## Owner testing
The designated development installations are disposable. Copy changed code, run `augment restart`, and leave testing to the owner. Report copy/restart command errors. Do not inspect every file, compare saved databases or protect guest passwords/history. Code recovery uses Git. This exception does not apply to distributed installers or other users' data.

## GitHub release
A push saves code remotely. It does not publish a release. Only publish a numbered release at the owner's request, after the [release checklist](VERIFICATION.md) passes on the exact candidate/package. Full tests belong here, not at every small edit.

Keep live data, credentials, generated installs and private operational records out of Git. Review the actual outgoing changes/history before transmission, even to a private repository. Never overwrite uncommitted work while changing branches or restoring code.

Change docs when usage/design changes. Keep handoff notes short and current. Historical development logs are not active requirements.
