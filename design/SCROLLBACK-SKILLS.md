# Terminal scrollback and procedural learning

## Terminal conversation

Linux terminal chat retains the current process's conversation output, including
replies taller than the viewport. Wheel and PgUp/PgDn browse it; Ctrl+End returns
to the newest output and resumes following. Incoming output and replaceable reply
previews do not pull a reader away from earlier retained lines. The status bar
shows the distance from latest. Shift+drag uses the terminal host's text selection;
Ctrl+Shift+C copies. Mouse reporting is restored on normal exit.

Navigation is handled before readline, so it remains available while a model turn
has paused the editor. The draft/cursor remain independent of the conversation.
Logical reply lines reflow when width changes; the reading anchor stays on the
same logical line/continuation when available. Shrinking below the minimum shows
resize guidance rather than permanently disabling the dock. Retention is for this
open terminal session, not a new transcript-resume feature or host scrollback API.

## Reusable skill creation

The harness now supplies its actual owner-library path and procedural-learning
policy on every decision, independently of optional authoring-guide/reader mods.
During ordinary authorized work, the agent should autonomously retain useful,
nontrivial verified procedures and improve matching owner skills. It should not
need an explicit request to save each lesson, create one for trivial work, copy
package skills into the owner library, or store task logs/secrets as skills.

There is no new save tool or write API. Existing ordinary edit-file/run-command
capabilities write `skills/<name>/SKILL.md`; the next decision discovers it using
the existing catalog. load-skill reads the current instructions/hash when enabled;
ordinary permitted file/command reads remain available when it is not. The optional
skill-management guide provides more detail, not an authoring gate. No mod is
force-enabled and access scope is unchanged. Without an available writer or writable
library, the harness does not tell the agent to save or claim it has done so.

## Focused offline checks

From `code/`, using Node 24 or newer:

```sh
"$NODE24" --test development/tests/scrollback.test.ts development/tests/reusable-skills.test.ts \
  development/tests/skill-mod.test.ts development/tests/terminal-theme.test.ts \
  development/tests/skins.test.ts development/tests/latency.test.ts
```

The reusable-skills test can exercise an extracted runtime by setting
`AUGMENT_TEST_PRODUCT=/absolute/path/to/extracted/augment`. It drives the real
Agent and file/command/reader dispatch with deterministic adapters, checking
creation, next-decision discovery, load, update/hash changes, and fresh-session
reuse. It also covers reader/guide disabled, all mods disabled, and workspace-only
access. This proves instruction delivery and persistence plumbing, not that a
live model will consistently select or author useful procedures.

For the actual CLI PTY check, install Python `pyte` in an isolated test environment
(no new shipped dependency), then from the repository root:

```sh
python code/development/tests/scrollback-pty.py "$NODE24" code testing/results/scrollback-skills/source-pty
python code/development/tests/scrollback-pty.py "$NODE24" /absolute/path/to/extracted/augment testing/results/scrollback-skills/extracted-pty
```

It runs only a loopback deterministic HTTP provider and isolated temporary data.
It exercises 300 long reply lines, earlier owner output, wheel/page/latest keys,
navigation during a held provider turn, follow-latest, draft/cursor/delete input,
resizing/recovery and terminal attribute restoration. Evidence includes ANSI bytes,
rendered screen snapshots and machine-readable outcomes. No remote guest, live
model, WebUI gate or deployment is involved.
