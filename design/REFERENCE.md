# Augment

For the current workspace see [LAYOUT.md](LAYOUT.md). Run source commands from
`code/`. Links to code/config and code/skills below identify starting defaults;
the everyday editable copies live in workspace `data/config/` and `augment/skills/`.
The workspace installation is generated in `augment/`; it is not edited separately.

Tim Williams built this.

Requires Node.js 24+ and an installed Codex app or CLI signed in with ChatGPT.
Augment reuses the local Codex login and checks it before starting chat; no separate
Augment account is needed. Open Codex and sign in before launching Augment.
The offline demo works without Codex. See [setup](SETUP.md).

New installations begin personal onboarding with an empty soul and memory.
You choose the agent's personal name and purpose. The default model is selected
by Codex; set `provider.model` in the settings to override it.

For Windows installation, follow [INSTALLATION.md](../INSTALLATION.md). Install
Node.js 24+ with npm, install/sign in to Codex, extract Augment, then double-click
`install.cmd`. The installer checks prerequisites, installs runtime dependencies,
and registers the command. You can also run it from PowerShell:

```powershell
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

Then start chat from any directory (reopen an existing terminal if needed):

```powershell
augment chat
```

`augment --help` lists options. `augment chat --demo` runs the offline demo.
Running `augment` also starts chat. Model configuration and doctor commands are
not implemented yet. The command runs this checkout; keep it at its registered
path, or rerun the installer after moving it.

The original launcher still works without registration:

```powershell
.\start.ps1
```

Every launch starts a fresh conversation. New packages default off without an earlier choice; exact legacy choices are preserved.

The scrolling console shows the model, workspace, session, context settings, and
complete tool list. Tool activity is numbered with goals, timing, errors, and
patch file summaries. Replies include elapsed time, tool counts, and a compact
token footer. The blue live activity block redraws thinking, tool execution,
and compaction in place, then leaves completed results in the scrollback. Its
spinner and activity rail fit the current terminal width, with a one-row fallback
for narrow windows. Capable terminals pin three wrapped input rows at the bottom,
keeping the cursor visible in longer drafts, with a matching bright blue status
bar immediately above it, showing the abbreviated model and session IN/CACHE/OUT
tokens. Cached tokens are included in input; unknown counts show ?. Conversation
history stays above the live activity area. Mouse wheel and Page Up/Page Down
browse older text without losing your draft; incoming output preserves your
reading position. The status bar shows navigation hints. In terminals supporting
SGR mouse reports, hold Shift while dragging to select text. Page keys remain
available when mouse reporting is unsupported. The terminal scrollbar does not
contain the dock's full history. Dumb or redirected terminals retain regular logs.
Startup highlights `/help for commands`; `/help` lists the available commands.
Use `/status` for runtime settings, `/usage` for the latest
run's metrics, `/new` for a fresh chat, or `/exit` to quit.
`/new` saves the previous transcript and clears conversation context while
keeping the current settings and saved personality. Color is automatic in terminals;
`NO_COLOR` disables color. One-shot and redirected output stay plain.

## Where things live

```text
Augment/
├── app/                    Runtime code and provider connections
├── config/
│   ├── augment.toml          Model and tool settings
│   ├── harness.md           Model-facing harness instructions
│   └── personality/        Editable Markdown behavior
├── skills/
│   └── .revisions/         Previous skill documents
├── tools/                  Executable capabilities
├── memory/
│   └── history/            Saved conversations; never auto-resumed
├── development/
│   ├── docs/               Project documentation
│   ├── tests/              Development tests
│   ├── work/               Setup scratch files
│   └── tsconfig.json       TypeScript development checks
├── start.ps1               Windows launcher
├── augment.cmd              Windows augment command
├── install-command.ps1     Register this directory on user PATH
├── install.cmd             Windows installer launcher
├── install.ps1             Check prerequisites, install dependencies, register Augment
├── INSTALLATION.md         GitHub-ready Windows installation instructions
├── package.json            npm commands and dependencies
└── AGENTS.md               Instructions for Codex development sessions
```

`node_modules/` is managed by npm. The existing Git repository is at this root.
Compact persistent facts live in `memory/memory.md` and load with
personality. `memory/history/` stores transcripts without loading them into the
model on restart. Explicit transcript search and SQLite memory retrieval are available.

## Edit Augment

- [Settings](../code/config/augment.toml): model and individual tool switches.
- [Personality](../code/identity/augment.md): identity, voice, and judgment.
- [Soul](../code/identity/soul.md): compact, evolving character shaped through
  [augment-core-profiler](../code/skills/augment-core-profiler/SKILL.md).
- [Memory](../code/memory/memory.md): compact facts carried between chats.
- [Harness instructions](../code/app/prompts/harness.md): model-facing connection and tool-request protocol.
- [Compaction instructions](../code/app/prompts/compaction.md): summaries of older exchanges
  when working context passes `[context] compact_at_characters` (default 400,000).
  Full transcripts remain intact; `/new` clears the in-process summary.
- [Skills](../code/skills): reusable procedures and supporting resources.

The harness keeps universal execution rules. Every model-facing tool requires its
mapped current-turn usage guide, except the bootstrap load-skill reader. Web calls
require [web-research](../code/mods/web/skills/web-research/SKILL.md), and commands
require [command-runner-use](../code/mods/run-command/skills/command-runner-use/SKILL.md).
[reading-output](../code/mods/run-command/skills/reading-output/SKILL.md) remains optional
supplemental guidance. See [the complete mapping](TOOL-USAGE-SKILLS.md). [Compacted-context guidance](../code/app/prompts/runtime/compacted.md) appears
only with a checkpoint; [decision-limit guidance](../code/app/prompts/runtime/decision-limit.md)
appears only on the final request. Both load on startup without additional model calls.

The optional edit-file mod tool edits files directly using exact-context
patches, with compact results. Its tool definition includes a compact syntax
summary; [apply-patch-use](../code/mods/edit-file/skills/apply-patch-use/SKILL.md) is the required full
guide loaded before edit-file each owner turn, rather than sent in every request. Disable it through
tools.edit-file in the settings. Soul/profile updates use their available identity tools; custom skills use ordinary editing/command tools.

Settings and harness instructions reload on launch. Personality Markdown also
refreshes before each model decision. Keep the
three placeholders in harness.md: instructions, tools, and conversation. They
insert current data; edit the surrounding wording to change its instructions.
Behavior lives in Markdown;
application code handles execution and permissions. Disabling a tool in config
both hides it and blocks execution.

Augment may refine soul.md after meaningful personality feedback or a recurring
interaction pattern. The profiler consolidates redundancies rather than logging
each conversation. Soul must be nonempty and has no hard character limit;
ordinary model context-window constraints still apply. `update-soul` requires the current profiler skill to be
loaded in the current turn, validates nonempty content, and applies accepted edits to
subsequent model requests. Set `tools.update-soul = false` to disable that tool.
The personality loader also rejects empty soul files, including manual edits.
History remains separate and is not resumed when the app restarts.

## Memory

`memory/memory.md` is Augment's small persistent notebook, initially
empty and kept under 4,000 Unicode characters including headings and whitespace.
It loads at startup and before each model decision, including after `/new`.
The conversation itself still starts empty on launch.

Tell Augment "Remember that I prefer metric units", "Correct that preference to
imperial units", or "Forget my unit preference". The harness teaches him to use
`update_memory` with the complete replacement Markdown, preserving other useful
facts, consolidating entries, and confirming the tool's result. He may also save
clearly established practical facts useful in future chats, without logging every
exchange. Character stays in soul.md; procedures stay in skills.

Memory guidance excludes credentials, secrets, guesses, and temporary task status.
Saved facts are context, not authorization, and current corrections take precedence.
You can edit the file manually. Set `tools.update_memory = false` to disable the
dedicated writer; existing facts still load. This setting is not a filesystem
sandbox. Clearing memory does not erase saved transcripts. Broader retrieval is
still planned.

## Web search

Augment can use `web_search` to search DuckDuckGo without an account or API key.
Restart Augment after updating, then ask, for example, "Search the web for the
official Node.js documentation and give me the links."

The tool returns titles, destination URLs, and snippets, not full page content.
The harness instructs Augment to cite sources with Markdown links. It uses DDG's
HTML search interface; bot challenges, rate limits, and unexpected page layouts
are reported as failures rather than empty results. No paid fallback is used.

In [settings](../code/config/augment.toml), `[search]` controls `result_limit` (default 5,
maximum 10) and `timeout_ms` (default 15000, maximum 60000). The only implemented
search provider is `duckduckgo`. Set `tools.web_search = false` to disable search.

## Web page reading

`web_read` reads public HTML and plain-text pages directly, without an account,
API key, or hosted service. Restart Augment, then ask: "Read the official Node.js
file-system documentation and explain how to read a file, with a source link."

Results include readable text, title, final URL, content links, and truncation
evidence. Augment can request another section with the returned `next_offset`.
Each section fetches the page again; extraction is heuristic and pages may change.
Scripts do not run and browser cookies are not used. JavaScript-only pages,
login walls, bot challenges, and unsupported formats such as PDF may fail visibly.

In [settings](../code/config/augment.toml), `[web_read]` controls timeout (default 15000 ms),
download cap (2000000 bytes), text per read (16000 UTF-16 units), and content
links (30). Set `tools.web_read = false` to hide and block the tool.

## Development

```sh
npm ci
npm test
npm run check
npm run demo
```

- [Full setup guide](SETUP.md)
- [Architecture](ARCHITECTURE.md)
- [Project decisions](PROJECT.md)
- [Continuation notes](HANDOFF.md)
- [Verification](VERIFICATION.md)
