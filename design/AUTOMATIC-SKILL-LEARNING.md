# Automatic owner skill learning and terminal personal name

## Owner settings

`config/augment.toml` has independent `[skill_learning]` `foreground` and
`background` booleans. Each omitted value means true; non-booleans are errors.
Foreground controls unsolicited ordinary-work authoring guidance, not reading or
explicit owner skill requests. Background controls post-response review inference.
No setting enables a mod or changes an access level. One conversational
`/onboarding` answer sets both; an explicit mixed choice is also representable.
Skipping preserves the effective current pair. Only the reviewed owner
`/onboarding confirm` transaction saves identity/config together. Existing completed
onboarding is not restarted on update. Config, setup, skin, permission, Clock and
onboarding edits retain owner comments; older config gets explanatory comments.

## Library and migration

Owner-created skills live at `<data-root>/skills/custom/<name>/SKILL.md` (normally
`~/.augment/skills/custom/`). The custom root is the catalog/reader/foreground
instruction/reviewer authoring root. Mod skills remain in their packages. Existing
stock core guides remain top-level, readable, and ineligible for review edits.

Startup and staged update/local-install migrate whole old owner skill directories
by same-filesystem rename, preserving supporting files and per-package revisions.
The old shared `.revisions` tree moves when its new destination is absent; a
pre-existing new revision tree leaves the old tree intact, never overwrites it.
Known shipped/retired guide names and shipped inventory provenance keep edited
stock guides in place rather than silently reclassifying them as owner creations.
`.shipped-guides.json` retains that provenance after later inventories change.
All moves are preflighted; an owner destination/package-name collision refuses
migration and retains both copies. Interrupted completed renames are idempotent on
restart. This is not a multi-directory crash-atomic migration or a permission grant.

## Scheduling and restricted execution

The installed Hermes reference increments its skill counter in iteration
**preparation**, including the final reply iteration, not once per individual tool
inside a batch. Augment has one model tool action per decision and counts those
same prepared decisions when an ordinary authoring route is available. At **10**,
a saved/delivered response makes review eligible immediately. Reading the counter,
foreground skill saves and cancelled/failed reviews do not consume pending coverage.
Only a successful reviewer snapshot subtracts its frozen decision count.

Every owner turn also arms a **universal 15-second quiet check**, including fewer
than10 decisions, failed/exhausted turns and later corrections after a mid-chat save.
Quiet starts after the turn ends; active owner work always takes priority. An open
normal console or native WebUI launch resumes durable pending conversations after
that quiet interval, without requiring a service, a new owner turn or original-task
replay. Closing cancels owned inference/timers but leaves evidence and proposals on
disk. A pre-fix Build18 transcript that was never journaled is not retroactively
classified as reviewed/unreviewed; this journal covers material admitted by this fix.

Augment does **not** have Hermes' managed inference supervisor identity/idle slots.
Consequently it cannot truthfully apply the managed-local 15-second settle,
5-second idle-queue polling, 30-minute age-out or three preemption-requeue policy.
Those remain an integration dependency, not fabricated parity. The new universal
quiet check is a separate opportunity, **not** a claim of managed-local idle gating.
All existing routes, including arbitrary private-LAN OpenAI-compatible endpoints,
remain normal routes. No provider change, local endpoint guess, service or supervisor
was introduced.

One OS-released SQLite lease per data root admits a reviewer across CLI/WebUI/task
processes. Shared live-turn markers include PID start identity. Owner admission
cancels local reviews immediately and cross-process reviews on a 100ms **cancellation**
check (not a managed-local queue); it waits at most one second for release before
continuing. Session/service close cancels owned passes. The private SQLite evidence
journal is per originating conversation and independent of optional memory mods.
Capture happens after transcript save but before retention/compaction, or directly
when memory is disabled. Stable entry identities deduplicate capture. Entries over
6000 characters split into ordered fragments; none are tail-truncated away.

Each pass freezes an oldest-first coverage watermark before inference. Later owner
messages remain pending. Successful chunks drain until covered, including valid
empty snapshots; covered material alone never triggers inference again. Contention,
preemption, malformed output, provider/storage failure or process death cannot advance
coverage. Failure does not poll/retry forever: the next owner activity or normal
launch offers another attempt. Queues for different conversations are never combined.
No service/supervisor is required or newly installed.

A pass uses the same configured provider through a separate cancellable adapter,
no task tools, an oldest-first transcript chunk (24k characters / at most80 fragments),
opening owner instruction plus two preceding fragments for task context, relevant
owner skill documents (48k characters / at most20, prioritizing originating receipts),
the catalog, and a 60-second
absolute request bound. Usage is separate in `memory/skill-learning.db`
`reviews`, not charged to the ordinary conversation run. Existing
`private/skill-learning/changes.db` moves as a complete SQLite family on update or
first use, preserving receipts, usage, pending evidence and saved plans. Both
locations present means refusal, not a merge or overwrite; close older consumers
normally before migration. Only the emptied legacy directory is removed; unknown
files stay. Whole-installation backup/restore includes this database through its
existing SQLite snapshot path, including committed WAL data. Restoring an older
backup may restore the legacy location; first use migrates it again. Handled move
errors roll back; interrupted partial-family moves refuse conflicting state rather
than guessing which history to keep. A valid empty changes
array completes that snapshot quietly. Owner-taught processes/corrections are valid
attributed procedures; they do not require execution and are not labeled independently
verified. Model-proposed unexecuted fixes remain ineligible. At most three SKILL.md
replacements may be proposed; supporting
files cannot be created/edited by this increment. Existing local links must resolve
within the package. The internal adapter checks the owner access policy and enabled
ordinary writer routes again at publication. A shell route with a required command
skill alone is conservatively ineligible; review never bypasses its prerequisite.
Disabled packages reserve their skill names, too.

Each skill publication is individually validated, conflict-checked and atomic,
with fsynced staging, exact readback and committed hash. Multi-skill changes are
not one transaction; earlier verified changes may survive a later failed edit.
Validated proposals and original expected bytes persist before publication. Restart
replays those proposals without reinference; exact committed bytes are skipped without
a duplicate save/receipt. Superseding owner edits invalidate the stale proposal while
leaving evidence pending for a fresh review. Only after all proposed bytes are verified
does one coverage transaction advance the frozen watermark and subtract its counter.
The prepared-change journal recovers a receipt after a crash only when actual
committed bytes match. No deletion, package shadowing, merging, permissions,
identity/config/memory edits or original task replay are available to the reviewer.
The trusted host-account/Level5 boundary is unchanged.

## Receipts and display

Verified writes produce `Created skill: <name>` / `Updated skill: <name>` and a
short actual added/changed-text summary, not a model's proposed success claim.
Receipts contain stable ID, originating session, name/action, SHA256 revision,
source and time. Background receipts persist independently of optional memory
mods; foreground observations cover valid custom SKILL.md changes made through
ordinary dispatched edit/command actions. Invalid/colliding claims get no receipt.

Before a safe provider decision, that conversation receives up to eight pending
receipts as labeled runtime evidence; acknowledged recent receipts remain pinned
outside the transcript/compaction input. Delivery acknowledgement follows a
successful provider decision, so a failed request leaves them pending. Older history
remains in the private database for owner administrative inspection. There is no
notification-only model turn. Other conversations receive no receipt/context.
WebUI details expose only that session's receipts; notices render as inert text.
Review tools/output never become owner-role messages or duplicate assistant replies.

The terminal reads the agent's personal name from `identity/soul.md`: prefer a
single `Name: <personal name>` field. Explicit legacy “Your/My name is …” prose is
also recognized. No guess from user.md, A2A IDs, host names or credentials. Missing
or unnamed identity falls back to `AUGMENT`. Banner, reply labels and composing
previews refresh at decisions and after onboarding confirmation. Controls, terminal
escapes and bidi controls are stripped; names are display-cell bounded without
splitting Unicode graphemes. This does not rename Augment, its CLI, build or model.

## Verification scope

Focused source and exact extracted tests, real normal CLI sized PTYs with an
explicitly offline scripted provider, authenticated native WebUI TCP checks, and
loopback-routed exact bootstrap fresh install/actual Build18 update/repeat establish plumbing,
permissions, persistence, receipt delivery and display behavior. They do not prove
live-model usefulness or guest feature acceptance. Private acceptance evidence is not distributed. The owner handles live
copy/restart and existing LAN installer publication; no public release is implied.
