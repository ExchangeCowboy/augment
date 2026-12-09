# Authoring Augment 1.0 mods

Each package lives at `mods/<id>/` and starts inert from `mod.toml`. Augment reads metadata at startup, validates it, and loads components only when the separately stored owner choice in `config/mods.toml` is enabled. Admin → Mods changes the desired state; every enable or disable requires a normal Augment restart.

Every declaration must contain the exact string `AugmentVersion = "1.0"`. Numeric `1`, missing values, and any other string are rejected without importing package code or hooks. `Version` is an optional package release label and does not select the Augment contract. Current dispatch supports only 1.0; do not claim compatibility with another interface.

```toml
Id = "hello"
FriendlyName = "Hello"
FriendlyDescription = "A minimal local example."
AugmentVersion = "1.0"
Version = "0.1.0"
Skills = true
Tools = true
Widgets = true
```

IDs are lowercase letters/digits/hyphens, start with a letter, are under 64 characters, and match the package directory. Component flags are optional and independent; omitted means false. A false component is ignored even if its folder exists; a true component requires its folder. See AUTHORING.md for exact legacy migration mappings and generic hooks. Unknown/custom packages default off without an earlier owner choice. The curated shipped fresh defaults are declared in `code/config/mods.toml` and mirrored by the registry's missing-setting fallback; see `design/MODS.md` for the exact enabled set. Explicit saved choices and legacy settings are preserved, with the documented Vault-ID migration. All mods off remains plain chat. Onboarding components hide after durable completion without deleting installed files.

- `skills/<name>/SKILL.md` uses Augment's existing skill frontmatter. It remains package-local and read-only through the mod interface; it is never copied into the owner's main `skills/` folder.
- `tools/<name>/tool.json` and its entry use the existing lazy tool contract: `export async function execute(tools, args)`. Tool settings remain in create-only `config/<name>.toml`.
- `widgets/<id>.toml` has exactly `Id`, `FriendlyName`, and `Text`. Text is bounded plain text rendered with `textContent`; mods receive no static URL or HTML/script surface.
- Optional fixed `mod.ts` may export `onLaunch(tools)` and/or `onNewSession(tools)`. Only a valid, startup-enabled package is imported when the event runs.

Minimal widget:

```toml
Id = "hello-note"
FriendlyName = "Hello note"
Text = "Hello from a plain-text dock widget."
```

Validate from `code/` with Node 24 or newer:

```text
node --test development/tests/mods.test.ts
npm test
npm run check
AUGMENT_DATA_DIR=<empty-isolated-root> npm run demo
```

Packages and their executable tools/hooks run with the Augment host account's authority. Validation and lazy loading are safety boundaries against accidental activation, not a sandbox. There is no marketplace, dependency solver, hot reload, arbitrary mod static hosting, or compatibility guessing.
