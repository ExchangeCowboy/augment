# Augment development instructions

`code/` is the source and npm root. `augment/` is generated, not a second source tree. Keep live settings, identity, credentials, chats and runtime data out of Git.

## While building
- Make the requested change, not an extra feature or cleanup project.
- Read relevant code and the current handoff. Reuse context; do not reread every design document for each edit.
- One writer makes and fixes the change. AI reviewers are optional for a specific difficult or risky change, not required steps.
- Check changed behavior and directly affected parts on the development side. Use a small real check. Test-first is optional, useful for recurring bugs or difficult logic.
- Do not run the full suite, typecheck, demo or package checks for every small change.
- Group related reads, edits and commands. Reuse working tools and helpers.
- Use Git commits for source recovery once the baseline is committed. No per-edit backup folders or restore reports. Never discard unrelated or uncommitted work.
- Change docs when usage or design changes. Small edits usually need a clear commit message, not a long report.

## Disposable development test installations
- Copy changed code to the test installations and run `augment restart` on each machine.
- The owner tests there. No remote startup, feature, browser, model or package tests, whole-tree comparisons, database inventories or state backups.
- Loss of these test installations, including settings, passwords and history, is accepted. This does not apply to other users or machines.
- Report copy/restart command errors. Successful commands do not prove feature behavior.

## Numbered GitHub releases
- Publish only when the owner requests it. A code push or test-host update is not a release.
- Run `npm test`, `npm run check` and the offline demo against the candidate. Keep useful existing tests.
- Build and test the actual install package using [the release checklist](design/VERIFICATION.md). Reuse results for unchanged code; rerun checks affected by fixes.
- Protect real users' data in installer/update tests. Disposable guests do not waive product correctness.
- Check outgoing code, docs, history and packages for secrets and private data before sending them, even to private GitHub.

## Project conventions
Use [the short workflow](design/SELF-DEVELOPMENT.md) and [current handoff](design/HANDOFF.md). Consult architecture/design only as the task needs them. Plans and historical notes are context, not permission to implement them.

Run npm from `code/`. Node 24 or newer runs `app/cli.ts`. Use the documented account and environment. Keep model-facing prose out of providers; configuration is TOML and prose is Markdown. Personality refreshes each decision; keep soul under 2,000 characters and use augment-core-profiler when editing it. Fresh launches do not automatically replay transcripts.

Source runs default to `testing/data/`; installed runs use their own data root. `AUGMENT_DATA_DIR` selects an explicit root. `npm run install:local` creates a local installation when needed, not after every edit. Preserve real users' belongings in product update code. This is separate from the owner's disposable development hosts.

Do not silently change providers, copy provider credentials, publish releases or change repository visibility. Tools/mods run as trusted host-account code, not in a sandbox. Skill protection plans are not proof of implemented protection. Explain behavior in plain words and name who does what.
