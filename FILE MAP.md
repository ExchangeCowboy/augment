# Augment's folders

## Installed product (`augment/`)

- **app:** engine, dependencies, core prompts, logs and temporary files.
- **identity:** soul, user profile, owner overrides and base identity.
- **memory:** all memory layers, history, Cortex and optional legacy archive.
- **tools:** self-contained executable tools and their related documents.
- **config:** application and individual tool TOML settings.
- **skills:** reusable procedures.
- **workspace:** persistent working files.

## Development workspace

- **code:** authoritative source and automated tests; npm commands run here.
- **design:** requirements, decisions and plans.
- **testing:** practice, results and source-code rollback.
- **augment:** generated runtime package, not a second source tree.

See [the folder guide](design/LAYOUT.md) and [skill types](design/SKILLS.md).
