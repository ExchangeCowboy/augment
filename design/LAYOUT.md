# Augment's installed home

The installed application is one `augment/` directory. There is no separate `data/` tree.

```text
augment/
    app/                       engine and shared runtime dependencies
        cli.ts
        prompts/               engine instructions and harnesses
        dependencies/          shared third-party adapters
        package.json
        package-lock.json
        node_modules/
        logs/
        temp/
    identity/
        augment.md             base identity/operating guidance
        soul.md
        user.md
        souloverride.md
    memory/
        memory.md
        today.db
        memory.db
        corememory.db
        history/
        cortex/
        legacy/state.db        optional, supplied read-only archive
    tools/
        dream/
            tool.json          inert discovery metadata and default settings
            dream.ts
            runtime.ts
            dream.md
            dream-harness.md
            revisions/         dream-owned file revision records
        <toolname>/
            tool.json
            <toolname>.ts
            <related code and documents>
    Mods/
        AGENTS.md                author contract and starter example
        clock/
            mod.toml             inert AugmentVersion 1.0 package metadata
            mod.ts               optional generic lifecycle hooks
            tools/clock/         package-local lazy clock tool
        <package>/
            mod.toml
            skills/              optional package-local instructions
            tools/               optional existing-contract lazy tools
            widgets/             optional bounded plain-text widgets
    config/
        augment.toml           provider, context, onboarding and engine settings
        mods.toml              owner desired package states; restart required
        dream.toml
        <toolname>.toml
        avatar.toml            optional voice-interface settings
    skills/
    workspace/                 agent working files; not automatically emptied
```

Databases are created when their features first need them; empty installations do
not pretend an optional legacy archive exists. memory/cortex holds maintained
Markdown references, initially empty. The built-in cortex tool searches, reads,
creates and revision-checks exact updates; bounded relevant excerpts refresh before
owner decisions, separately from conversation memory. See [CORTEX.md](CORTEX.md).

## Tool loading and settings

At startup Augment discovers `tools/<name>/tool.json`, validates metadata and
creates only missing `config/<name>.toml` files. Existing settings are never reset.
Each tool config has `enabled = true` or `false`. Disabled tools are not offered
to the model and their executable module is not imported or run. Enabled modules
load on first use. New compatible tool folders require no central registration.
Support-only folders without tool.json are not registered, advertised, configured
or imported; malformed registered metadata still fails validation. A2A now has a
working manifest/dispatcher with dedicated strict peer/channel schema validation.
Its repository creates memory/a2a.db only on use, never during discovery. Explicit
augment serve starts the loopback service only after inbound commissioning; chat,
discovery and augment backchatter never start a listener. Shared copies live in
memory/backchatter.db; config/backchatter.toml contains create-only viewer settings.
Adding a tool adds executable code with the host account's authority; this is not
a sandbox or equivalent to adding a skill document.

Mods are self-contained under exact `Mods/<id>/`. Their inert manifests require
string `AugmentVersion = "1.0"`; unsupported packages contribute nothing executable.
External packages seed disabled in `config/mods.toml`; the shipped clock seeds
enabled for compatibility. Desired state is separate from the startup running set,
so Admin toggles always wait for restart. Mod skills are never copied into `skills/`.
Text widgets join the native dock through authenticated JSON, never arbitrary static
serving. Installed refresh preserves owner-added package folders while refreshed
shipped package paths win. See [MODS.md](MODS.md).

The manifest declares a tool name matching its directory, description, parameter
schema, entry `.ts` file and default settings. The entry exports
`execute(context, args)`, returning a tool result. `context.toolConfig(name)`
provides its validated current settings. Metadata and per-tool files are trusted
local installation inputs, not a hostile plugin isolation system.

`augment setup` selects the provider and writes tool switches into their individual
TOML files. Settings apply on restart. Configuration may name an environment variable
for a provider credential; do not write passwords or provider tokens into TOML.

## Running and updating

`augment` starts chat; `augment --help` lists commands. The default command working
directory is `augment/workspace`; `--cwd` explicitly selects a different directory.
Identity plus `memory/memory.md` refresh during conversation. Logs and temporary
application files stay under `app/logs` and `app/temp`.

`AUGMENT_DATA_DIR` is retained for explicit isolated/test roots, not a default
sibling-data layout. Normal installed runs use the installation root. Old
`installation.toml` sibling pointers are no longer consulted.

## Development workspace versus installed product

The development workspace contains `code/`, `design/`, `testing/` and the
generated `augment/` product. `code/` remains the source npm root; do development
there, not in generated `augment/`. Use focused local checks while building and
full checks before a numbered release. Run `npm run install:local` only when a
generated installation is needed. Packages contain runtime files, not development
tests. Source rollback uses Git.

The owner's designated development machines are disposable: copy changed code,
restart Augment and leave testing to the owner. No guest-state backups or
preservation checks are needed. This exception does not apply to distributed
installers or other users' settings, history or credentials.

Regular/Protected skill behavior remains accepted future design, not an already
implemented lock. See [SKILLS.md](SKILLS.md).
