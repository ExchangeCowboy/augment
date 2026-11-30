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
        mainmemory.db          remember-owned conversations, tidbits and receipts
        cortex/                authored documentation, created only on use
        a2a.db                 independent operational communication state
    tools/
        <toolname>/
            tool.json
            <toolname>.ts
            <related code and documents>
    mods/
        AGENTS.md                author contract and starter example
        remember/              conversation persistence, recall and identity proposals
        dream/                 bounded source organization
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

Databases are created only when enabled features first need them; no legacy memory archive is loaded. data/cortex holds maintained
Markdown references, initially empty. The built-in cortex tool searches, reads,
creates and revision-checks exact documentation updates; automatic excerpts are off by default. See [CORTEX.md](CORTEX.md).

## Tool loading and settings

At startup Augment discovers `tools/<name>/tool.json`, validates metadata and
creates only missing `config/<name>.toml` files. Existing settings are never reset.
Each tool config has `enabled = true` or `false`. Disabled tools are not offered
to the model and their executable module is not imported or run. Enabled modules
load on first use. New compatible tool folders require no central registration.
Support-only folders without tool.json are not registered, advertised, configured
or imported; malformed registered metadata still fails validation. A2A now has a
working manifest/dispatcher with dedicated strict peer/channel schema validation.
Its repository creates data/a2a/a2a.db only on use, never during discovery. Explicit
augment serve starts the loopback service only after inbound commissioning; chat,
discovery and augment backchatter never start a listener. Shared copies live in
data/a2a/backchatter.db; config/backchatter.toml contains create-only viewer settings.
Adding a tool adds executable code with the host account's authority; this is not
a sandbox or equivalent to adding a skill document.

Mods are self-contained under exact `mods/<id>/`. Their inert manifests require
string `AugmentVersion = "1.0"`; unsupported packages contribute nothing executable.
New valid packages default off without an earlier choice in `config/mods.toml`; exact legacy and explicit owner choices are preserved. Desired state is separate from the startup running set,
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
Identity Markdown refreshes during conversation; remember provides tool-only source recall. Logs and temporary
application files stay under `app/logs` and `app/temp`.

`AUGMENT_DATA_DIR` is retained for explicit isolated/test roots, not a default
sibling-data layout. Normal installed runs use the installation root. Old
`installation.toml` sibling pointers are no longer consulted.

## Development workspace versus installed product

The development workspace contains `code/`, `design/`, `testing/` and the
generated `augment/` product. `code/` remains the source npm root; do development
there, not in generated `augment/`. Use focused local checks while building and
select affected checks before publication, reusing unchanged evidence rather than
automatically repeating broad suites. Run `npm run install:local` only when a
generated installation is needed. Packages contain runtime files, not development
tests. Source rollback uses Git.

The owner's designated development machines are disposable: deliver accepted
builds through the customer installer and leave feature/model testing to the owner.
Never force-close owner sessions to bypass installer safeguards. No guest-state backups or
preservation checks are needed. This exception does not apply to distributed
installers or other users' settings, history or credentials.

Regular/Protected skill behavior remains accepted future design, not an already
implemented lock. See [SKILLS.md](SKILLS.md).
