# Augment mod contract 1.0 — complete starter

This is the current author contract. Component flags are independent and optional: omitted means false. Any statement in the earlier AGENTS.md requiring all three flags is superseded by this contract and the executable validation tests.

Create this tree under the installation's exact lowercase `mods/` folder (not the owner skills folder). Keep persistent mod-specific state in `data/<mod-id>/`, separate from package code; use `modDataDirectory(tools.root, '<mod-id>')` from `app/mod-data.ts`. Do not create new root-level state folders, put secrets in config, or relocate shared core memory. The whole-installation backup includes every package and its data. Conflicting `Mods/` and `mods/` trees are refused, never merged:

```text
mods/hello/mod.toml
mods/hello/tools/hello/tool.json
mods/hello/tools/hello/hello.ts
mods/hello/skills/hello-guide/SKILL.md
mods/hello/widgets/note.toml
```

`mod.toml`:

```toml
Id = "hello"
FriendlyName = "Hello"
FriendlyDescription = "A minimal skill, executable tool and plain-text widget."
AugmentVersion = "1.0"
Version = "0.1.0"
Skills = true
Tools = true
Widgets = true
```

`AugmentVersion` is required, must be a string, and must be exactly `"1.0"`. It declares the Augment interface, separate from optional package `Version`. Missing/numeric/other values are rejected before any executable import. No legacy adapters or compatibility guessing exist. The explicit supported-version check is in `app/mods.ts`.

Id matches its directory, starts with a lowercase letter and contains lowercase letters, digits or hyphens, at most 63 characters. FriendlyName (100 characters maximum) and FriendlyDescription (500 maximum) are required nonempty strings. Unknown manifest keys are rejected. Skills, Tools and Widgets are independently boolean when present; absent or false components are never registered. True requires the corresponding folder. No arbitrary entry paths are accepted in mod.toml.

`tools/hello/tool.json`:

```json
{"name":"hello","description":"Return a local greeting.","usageSkill":"hello-guide","parameters":{"type":"object","properties":{},"additionalProperties":false},"entry":"hello.ts","defaults":{"enabled":true}}
```

`tools/hello/hello.ts`:

```typescript
export async function execute(tools, args) {
  if (Object.keys(args).length) throw new Error("hello expects no arguments");
  return {ok:true,data:{greeting:"Hello from the package-local tool."}};
}
```

Tool names allow lowercase letters/digits/underscores/hyphens, start with a letter, and are at most 63 characters; entry basenames allow the same characters and end in .ts. Provider action parsing accepts the exact dash name without normalization. Tool names are installation-wide and must not collide with core/other enabled tools. Tools are lazily imported on execution. The context is the native `Tools` object (`root`, `cwd`, `toolConfig(name)`, `execute(name,args)`, and other existing methods); settings seed only missing `config/<toolname>.toml`. Never use settings to store credentials.

`skills/hello-guide/SKILL.md`:

```markdown
---
name: hello-guide
description: "Use the hello demonstration tool."
---

Call hello with an empty argument object for a local greeting.
```

Every model-facing tool must declare its usage guide in tool.json (`"usageSkill":"hello-guide"`) and load it this turn before execution. Related tools may share a guide. Missing mapping or missing/invalid guide blocks that tool; only load-skill is exempt. Command consumers also declare `commandSkill: true` (all calls) or an array of exact action names so the configured extra command guide is checked before effects; this never replaces usageSkill. See [usage requirements and migration](../../design/TOOL-USAGE-SKILLS.md). The optional `load-skill` mod reads this file directly. Skills are instructions, not executables. Author custom `skills/custom/<name>/SKILL.md` with ordinary file/command tools; there is no save_skill tool or direct saving API. Load the skills-only `skill-management` guide when enabled for authoring, maintenance and custom-skill usage. Never shadow a package-local skill in main `skills/`; duplicate names fail.

`widgets/note.toml`:

```toml
Id = "note"
FriendlyName = "Hello note"
Text = "Hello from the package-local widget."
```

Widgets have exactly those fields, plain text only (8000 maximum), and namespaced IDs `mod:hello:note`. They join Admin → Widgets → Edit Widget Layout → Add after the package is running. There is no HTML/JavaScript widget API or mod static URL; authenticated same-origin JSON delivers text using native `textContent`.

Optional package-local `mod.ts` may export `onLaunch(tools)` and/or `onNewSession(tools)` returning void or a Promise. It may also export `onBeforeTurn(tools, query)`, returning one tool-role `Entry` (or undefined), synchronously or through a Promise. Its content must be a string no longer than 16,000 characters. The normal owner Agent calls this before each model decision, including tool continuations; evidence is pinned outside durable history and compaction. The restricted peer runner does not call it. Keep reference data labeled untrusted and handle unavailable reads honestly. Hook failures are visible turn failures; Cortex handles its own read errors as unknown. Generic lifecycle hooks belong to the package, not a component; if a hook uses a tool, check `tools.enabled(name)` first. Do not import executable component files at module top level if that component can be false. A disabled package is not imported and no hooks run. Hooks can fail startup/new-session visibly; they are not sandboxed.

## Enablement, restart and trust

New packages default **off** without an earlier choice. Existing saved mod choices win; exact legacy tool-local and main-config choices migrate without force-enabling. The new shipped mappings are:

| Legacy tool | Package | Current tool |
|---|---|---|
| a2a | a2a | a2a |
| run_command | run-command | run-command |
| apply_patch | edit-file | edit-file |
| teach | teach-agent | teach-agent |
| update_soul | update-soul | update-soul |
| update_user | update-user | update-user |
| complete_onboarding | onboarding | onboarding-tool |

The existing load-skill and skill-management behavior is retained. New tool-local settings copy the exact legacy file only when the new file is absent. Legacy main-config false remains a disable. Review choices with `augment mods` or Admin → Mods, then restart; saving never hot-loads/unloads code. All mods off permits plain chat. No reader or onboarding is required to converse. Disabled packages are not imported. Settings and owner data stay in their established locations; retirement is limited to exact obsolete shipped paths from `app/remaining-mods-migration.json`. Stock feature guides move into packages; edited legacy guides remain inert `SKILL.pre-mod.md` files.

Onboarding is one package with onboarding-tool and onboarding-skill, replacing the old completion tool and personal-onboarding guide. Both disappear from model specs/catalog and direct loader/dispatch access after durable `[onboarding] first_run = false`, including already-open chats. Installed files remain. New chat never resets completion; interrupted setup stays pending. Explicit owner reset remains setting first_run=true. Identity saves and completion are separate: save agreed identity/user notes, invoke onboarding-tool, inspect success, only then report completion. Completion prose never changes the flag.

## Generic package availability and extensions

Optional `[Availability]` contains `File = "config/augment.toml"`, `Path = ["onboarding", "first_run"]`, `Equals = true`. The relative config file is checked against a boolean TOML value on every component visibility query, not cached in each chat. Package enablement remains restart-frozen; this condition controls component visibility without deleting files. The condition is declarative and needs no disabled-code import.

A package lifecycle module may export `automaticSkills(tools): string[]`; the owner Agent delivers these current guides when the enabled package is available. With no returned guides it does not start a model turn. Optional `extensions` is a map of named async/sync functions, called through `ModRegistry.extension(name,...args)`. Only running packages can supply them; duplicate names fail. A2A owns its explicit command, inbound snapshot, commissioned-service selection and WebUI communication/sync extensions. Core supplies only generic dispatch. Existing shared owner/background coordination remains core and does not import A2A execution or SDK code. Package-local SDK adapters use app/package.json to resolve installed locked dependencies; retain explicit SDK type aliases alongside runtime values.


Mods execute with the host account's full authority. Path/schema validation is not a sandbox. Install only trusted code. No marketplace, dependency solver, arbitrary static hosting or hot reload is implemented.

## Validate and verify

From source `code/`, with Node >=24:

```sh
node --test development/tests/mods.test.ts
npm test
npm run check
AUGMENT_DATA_DIR=/absolute/new/isolated-fixture npm run demo
```

The tests create a newly authored package and exercise actual tool dispatch, direct skill loading, widget docking, disabled import/hook boundaries, exact contract version checks and restart-only state. The durable task evidence under `testing/results/mod-framework/` adds authenticated real Chromium/source/generated/extracted checks. Test with stock isolated belongings, not owner credentials/memory. A package may omit Widgets. A tool package may omit Skills only when each tool maps to an independently available, directly loadable guide; missing guides block execution.

## Optional conversation persistence

A running package may export async `sessionPersistence(tools)` from mod.ts,
returning `{save(session, history, complete?), load(session)}` or undefined. Only
one adapter may be supplied. Check the package's tool enablement before importing
its store. Constructors must not open state. Core has no transcript/legacy fallback;
without an adapter chats remain in memory and metrics are not searchable transcripts.
The Agent awaits the current owner's source transaction before any model/tool decision,
and records transitions/final saves idempotently under one selected session ID.
`currentOwnerMessage` is harness-owned, never a tool argument. It is not available
to restricted peer runners. Entry memoryPosition and memoryId are internal, nonenumerable metadata. memoryId is the persisted m-<number> identifier; do not reconstruct it from the harness session handle and position.
A persistence hook has the same trusted-host-code status as other mod hooks.
