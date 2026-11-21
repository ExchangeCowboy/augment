# Augment mod contract 1.0 — complete starter

This is the current author contract. Component flags are independent and optional: omitted means false. Any statement in the earlier AGENTS.md requiring all three flags is superseded by this contract and the executable validation tests.

Create this tree under the installation's exact `Mods/` folder (not the owner skills folder):

```text
Mods/hello/mod.toml
Mods/hello/tools/hello/tool.json
Mods/hello/tools/hello/hello.ts
Mods/hello/skills/hello-guide/SKILL.md
Mods/hello/widgets/note.toml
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
{"name":"hello","description":"Return a local greeting.","parameters":{"type":"object","properties":{},"additionalProperties":false},"entry":"hello.ts","defaults":{"enabled":true}}
```

`tools/hello/hello.ts`:

```typescript
export async function execute(tools, args) {
  if (Object.keys(args).length) throw new Error("hello expects no arguments");
  return {ok:true,data:{greeting:"Hello from the package-local tool."}};
}
```

Tool names are installation-wide and must not collide with core/other enabled tools. Tools are lazily imported on execution. The context is the native `Tools` object (`root`, `cwd`, `toolConfig(name)`, `execute(name,args)`, and other existing methods); settings seed only missing `config/<toolname>.toml`. Never use settings to store credentials.

`skills/hello-guide/SKILL.md`:

```markdown
---
name: hello-guide
description: "Use the hello demonstration tool."
---

Call hello with an empty argument object for a local greeting.
```

The native `load_skill` reads this file directly. Mod skills are read-only through `save_skill`, never copied to main `skills/`; duplicate names fail rather than shadowing an owner skill.

`widgets/note.toml`:

```toml
Id = "note"
FriendlyName = "Hello note"
Text = "Hello from the package-local widget."
```

Widgets have exactly those fields, plain text only (8000 maximum), and namespaced IDs `mod:hello:note`. They join Admin → Widgets → Edit Widget Layout → Add after the package is running. There is no HTML/JavaScript widget API or mod static URL; authenticated same-origin JSON delivers text using native `textContent`.

Optional package-local `mod.ts` may export `onLaunch(tools)` and/or `onNewSession(tools)` returning void or a Promise. Generic lifecycle hooks belong to the package, not a component; if a hook uses a tool, check `tools.enabled(name)` first. Do not import executable component files at module top level if that component can be false. A disabled package is not imported and no hooks run. Hooks can fail startup/new-session visibly; they are not sandboxed.

## Enablement, restart and trust

External packages first appear disabled. Enable through authenticated Admin → Mods, then restart Augment. Running and desired states are distinct; pending changes never hot-load/unload tools, skills, widgets or hooks. `config/mods.toml` stores owner choices separately from manifests and preserves them through package upgrades/restarts/browsers. The shipped clock is the sole default-enabled compatibility exception; existing tool-specific disables still apply. Disabling retains tool settings/data. Invalid packages are shown with bounded errors and cannot be enabled.

Mods execute with the host account's full authority. Path/schema validation is not a sandbox. Install only trusted code. No marketplace, dependency solver, arbitrary static hosting or hot reload is implemented.

## Validate and verify

From source `code/`, with Node >=24:

```sh
node --test development/tests/mods.test.ts
npm test
npm run check
AUGMENT_DATA_DIR=/absolute/new/isolated-fixture npm run demo
```

The tests create a newly authored package and exercise actual tool dispatch, direct skill loading, widget docking, disabled import/hook boundaries, exact contract version checks and restart-only state. The durable task evidence under `testing/results/mod-framework/` adds authenticated real Chromium/source/generated/extracted checks. Test with stock isolated belongings, not owner credentials/memory. To author a tools-only package, omit Skills and Widgets and their directories; neither is loaded.
