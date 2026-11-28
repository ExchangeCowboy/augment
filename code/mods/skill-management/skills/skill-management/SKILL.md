---
name: skill-management
description: "Create, save, update and use custom skills with ordinary file and command tools."
---

# Custom skills

Skills are Markdown instructions, not executables or new tools. Use a skill when
its procedure helps the current task; do not load this guide before every skill.
The catalog advertises names/descriptions; load-skill reads full instructions and
records their current hash for this turn. Loading is not execution. Disabled mod
skills disappear after restart; owner skills remain discoverable independently.
If load-skill is disabled, ordinary file/command tools can read instructions,
but cannot satisfy a harness prerequisite requiring delivery through load-skill.
Explain that prerequisite and ask the owner to enable the reader and restart.

## Learn during ordinary work

Create or improve a skill autonomously when ordinary authorized work reveals a
useful nontrivial procedure, recurring pitfall or verified improvement. Do not
wait for an explicit save request. Skip trivial or one-off work; prefer improving
a matching owner skill over creating duplicates. This guide is optional: the
core harness advertises the actual owner-library path and learning policy even
when this mod is disabled. Neither this guide nor load-skill grants write access.

## Create and save

Use ordinary file tools (edit-file or run-command where enabled). The owner
library is <Augment data root>/skills/custom/<name>/SKILL.md, not the command cwd unless
that is the data root. Use the absolute owner-library path in runtime instructions;
do not guess a second library. Names use lowercase letters/digits separated by
single hyphens, under 64 characters, matching the folder. Check the catalog and
existing files first; duplicate names across owner and enabled mod libraries fail.
Never shadow or copy a package-local skill into the owner library.

Write YAML frontmatter exactly in this supported shape, followed by useful prose:

```markdown
---
name: example-procedure
description: "When to use this procedure, under 400 characters."
---

# Example procedure

Give prerequisites, concrete steps, checks and known pitfalls.
```

The document must have a nonempty body and at most 32,000 characters. Keep detail
in adjacent references and read them with ordinary file tools when needed.
Use valid JSON quoting for a quoted description; the parser accepts plain strings
or JSON double-quoted strings, not arbitrary YAML features. Exclude credentials,
private incidental facts and claims not established by actual results. Store
reusable lessons, not a session log. Creating a document grants no permissions.

## Update and verify

Read the current document first. Preserve unrelated owner content; make a scoped
edit rather than blindly overwriting it. There is no save_skill API, specialized
saving tool or automatic revision backup. Follow the owner's version-control or
backup policy before a consequential replacement. Mod skills belong to their
package; update that trusted package only with authorization. The mod interface
is not a filesystem sandbox: ordinary host tools remain subject to owner policy.

Read the exact saved file back, check the name/frontmatter/body, then use load-skill
when enabled to validate discovery and see the current instructions/hash. Invalid
owner documents are excluded from the catalog with an exact file diagnostic; they
do not block chat or ordinary permitted repair tools. Inspect and fix that file,
then reload; never silently rename/delete it or weaken validation to hide an error.
Package registration collisions and library path escapes are not document errors.
Catalog refresh occurs at each model decision; a running mod set changes only on restart.
An edit changes the hash: reload the skill this turn before any gated command,
soul edit or teaching operation depending on its current version. Exercise the
actual procedure safely before calling it verified; do not invent test outcomes.
