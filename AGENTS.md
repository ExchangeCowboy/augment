# Augment development instructions

`code/` is the source and npm root. `augment/` is generated, not a second source tree. Keep live settings, identity, credentials, chats and runtime data out of Git.

## While building
- Make the requested change, not an extra feature or cleanup project.
- Read relevant code and the current handoff. Reuse context; do not reread every design document for each edit.
- One writer makes and fixes the change. AI reviewers are optional for a specific difficult or risky change, not required steps.
- Check changed behavior and directly affected parts on the development side. Use a small real check. Test-first is optional, useful for recurring bugs or difficult logic.
- Do not run the full suite, typecheck, demo or package checks for every small change.
- Choose checks by the changed behavior, not by the list used for the previous task. Reuse unchanged results; test the final package once where packaging matters, not the same behavior through source, unnumbered, numbered and installed copies. Add broader checks only for a specific affected boundary or reproduced concern.
- Group related reads, edits and commands. Reuse working tools and helpers.
- Use Git commits for source recovery once the baseline is committed. No per-edit backup folders or restore reports. Never discard unrelated or uncommitted work.
- Change docs when usage or design changes. Small edits usually need a clear commit message, not a long report.
- Reuse existing build/deployment helpers. Do not create per-task verifier scripts, contracts or reports unless existing tooling cannot perform the needed action.

## Disposable development test installations
- Deliver completed development builds through the customer installer, not code-copy shortcuts. Fast source iterations remain local until a delivery checkpoint.
- Update the downloadable LAN installer with every completed code update as well. Exercise affected installed behavior locally and verify published bytes. Publish accepted distributable builds through the Linux preview policy below.
- Installer refresh is not installer requalification. Run broad fresh/update/repeat, rollback, dependency and preservation checks only when those paths change, a concrete concern warrants them or a concrete change-specific publication risk requires them. Keep normal package integrity/privacy checks.
- One delivery owner performs and records exact target readback. A parent checks that evidence and any specific concern; it does not routinely rerun the same tests, guest hashes or full artifact downloads. Missing or inconsistent evidence requires a targeted check, not automatic acceptance.
- The owner tests there. No remote startup, feature, browser, model or package tests, whole-tree comparisons, database inventories or state backups.
- Loss of these test installations, including settings, passwords and history, is accepted. This does not apply to other users or machines.
- Report copy/restart command errors. Successful commands do not prove feature behavior.
- Documentation/workflow-only changes do not trigger a build, installer refresh or guest update, including edits to the packaged development guide. Include that guide in the next normal code delivery; do not rebind an existing build.

## Numbered GitHub releases
- Ask Tim for a human-readable build name only after the candidate has passed acceptance and is selected for release, before finalizing release notes, unless he already supplied one. Failed or still-unverified candidates do not need names. Use his exact approved wording as the release-note title alongside the existing version/build identifier; the name does not replace technical build numbers or tags. A suggested example is not a confirmed name.
- Publish every accepted distributable build as a GitHub Linux preview using the exact tested archive; never publish failed candidates. Source-only iterations need not allocate a build.
- Before publication, review the changes and select affected checks, integrations and package risks. Record actual outcomes and reusable unchanged evidence; do not mechanically repeat full suites or unchanged matrices.
- Build and test the actual install package using [the release checklist](design/VERIFICATION.md). Reuse results for unchanged code; rerun checks affected by fixes.
- Protect real users' data in installer/update tests. Disposable guests do not waive product correctness.
- Check outgoing code, docs, history and packages for secrets and private data before sending them, even to private GitHub.

## Project conventions
Use [the short workflow](design/SELF-DEVELOPMENT.md) and [current handoff](design/HANDOFF.md). Consult architecture/design only as the task needs them. Plans and historical notes are context, not permission to implement them.

Run npm from `code/`. Node 24 or newer runs `app/cli.ts`. Use the documented account and environment. Keep model-facing prose out of providers; configuration is TOML and prose is Markdown. Personality refreshes each decision; soul must be nonempty, has no hard character limit, and uses augment-core-profiler for edits. Ordinary model context-window constraints still apply. Fresh launches do not automatically replay transcripts.

Source runs default to `testing/data/`; installed runs use their own data root. `AUGMENT_DATA_DIR` selects an explicit root. `npm run install:local` creates a local installation when needed, not after every edit. Preserve real users' belongings in product update code. This is separate from the owner's disposable development hosts.

Do not silently change providers, copy provider credentials, publish releases or change repository visibility. Tools/mods run as trusted host-account code, not in a sandbox. Skill protection plans are not proof of implemented protection. Explain behavior in plain words and name who does what.
