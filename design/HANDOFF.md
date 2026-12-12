# Current handoff

## The Experience — Build 63 · Linux preview

[The Experience](https://github.com/ExchangeCowboy/augment/releases/tag/v1-build-63)
ships the graphite WebUI, an anchored pendant with a working gemstone, conversation
pins and reading controls, activity details, usage and context indicators, automatic
Backchatter history and Memory Map controls. Keep the pendant and the waves
independent of pointer motion. CTX measures prepared characters against the
compaction threshold, not model tokens.

Source `058b7fc7a84da4bc459150f0d3ffd9fa038f494b`. The published archive SHA-256 is
`95eb82e7b6ab38a10c0556460f2031bf62606ba8f0892cd95dabda961abb29d7`.
All 780 directories and all 8,086 file paths from Build 62 remain. The two additions
are `experience.js` and `pendant.svg` under `app/webui/assets/`. No installation
paths, updater code, dependencies or stock owner defaults changed.

Checks: 32 focused source tests, eight targeted tests with package roots configured,
and an extracted Chromium run with an offline provider. The pendant stayed fixed on
pointer movement, the gemstone lit during work and settled on completion, and the
reply survived reload. Six isolated update checks using the prior download covered
preservation, repeat installation and SQLite readback with injected service managers.
The package content review had no outstanding findings. All three public assets
were downloaded anonymously and matched the reviewed bytes. Earlier handoffs below
are historical preparation notes.

## Memory Build 2: Electric Boogaloo — Build62 prepared, not published

Tim supplied this exact title. Clean public Build61 baseline was verified at
`24279ac372b3673d7648fa47724354f333be6ff6`, including matching frozen runtime
inputs. Build61's composer steering and private vault implementation are retained.

Work feedback now travels along actual existing edges: bright heads, short fading
tails, endpoint flashes and connected branching. Native accepted admission sends
an immediate content-free burst notification to both widget and standalone;
the existing foreground-only activity read remains authoritative. Root firing
ramps with elapsed work time over 18 seconds, not frame count, with independent
path, onset and travel-speed randomness. At most 160 travelers and 160 endpoint
flashes exist. Completion/Stop/failure stop spawning, leaving in-flight paths to
finish. Dense geometry bytes and within-layer/date edges match the baseline;
only a fixed streaming GPU buffer changes each frame. Canvas2D uses the same
travel geometry. Inventory refreshes retain elapsed work age and remap only paths
that still exist. Reduced motion is static; hidden/offscreen canvases suspend.
No new dependencies, exact memory-use telemetry, labels or counters were added.

Before allocation, eight selected native/renderer tests passed, plus nine focused
actual Chromium/native offline browser checks: immediate `Hey there` admission,
held thinking and tool work, increasing overlapping/branching travel, endpoint
flashes, completion, Stop with a once-only partial command effect, failure,
reduced motion, hidden/offscreen suspension and Canvas2D. Dense fixture has over
23,500 inventory points. Geometry parity also passed on 23,564 points and 84,828
mixed-layer edges. Evidence is ignored under
`testing/results/build62-electric/`. SwiftShader is a slow software renderer;
its adaptive resolution and bounded CPU submission were observed, not claimed
to demonstrate physical-GPU frame rate. Existing physical-GPU static-geometry,
composer steering, vault/PTY, background-review exclusion and installer evidence
are reused. No guest, live-model, broad-suite, backup or Dream tests were run.
Known historical typecheck diagnostics were not broadly rerun.

Final approved release notes were committed before immutable allocation. Build62
binds source `f16bfc23138da0be985babf7cdb64b1a25399b56`, inputs SHA256
`763510f8dc3d54134fe63b354f23fef9a27d7b4d58c9030265a4fb79e4dba190`.
Reservation commit `3bf2250c3734873fc802146cc032f698ab08318b`; ledger SHA256
`9926adfdc7d5d6ef1682a5d43eb138d696de8ec95262f5f93dc954c3bf3ed3d3`.
The 190,077,479-byte archive SHA256 is
`a6ab57698cc1cb0565b9d23dd0a151d9c1948bca11c003401f386c80ce4decfe`.

The exact numbered extraction passed all nine focused native browser checks in
`testing/results/build62-electric/extracted-browser-verified/browser-result.json`,
with widget/standalone/fallback screenshots alongside. It showed five signals
immediately on short admission; prolonged work increased from three live signals
at 1.4 seconds to 31 live signals and 148 cumulative branches at 20.4 seconds.
Completion left zero travelers/flashes and no further spawning. All 8,085 manifest
entries/inventory and safe archive metadata passed the existing promotion helper;
changed runtime assets and final notes are byte-identical to source. The normal
package privacy gate has no unexplained findings; 33 dependency explanations bind
to exact public lock-SRI bytes. Credential-free GitHub payload and review are at
`testing/results/build62-electric/github-payload/` and `review.json`.

Two post-allocation browser assertions failed on harness timing (a pending
reduced-motion frame and an arbitrary early sample coinciding with inventory
refresh). Original failures remain in `extracted-browser/` and
`extracted-browser-final/`; test-only waits now observe actual settlement/active
travel. The same archive subsequently passed all nine checks. No runtime input,
ledger reservation, archive byte or build number was rebound. Snap Chromium also
refused the hidden scratch profile during initial source testing; the existing
non-snap Chromium binary worked. SwiftShader performance limitations remain
explicit; these checks do not establish physical-GPU frame rate.

Nothing was pushed, published or deployed. Bishop owns outgoing review,
publication/public pointer and Trip delivery. Tim owns guest/live acceptance.

## A Little More Alive — Build 61 prepared, not published

Tim approved the exact name **A Little More Alive**. Final release notes were
committed before freezing inputs. Build61 binds source
`0d432ca57f39f54f08a519d575f6f44c53e379a2`, input SHA256
`32628619246c2e87b4f284bac3653dc189bd4377a879bfe2f7a682fb31d84981`;
reservation commit `080efe74d0600988059b7a9e285068f5aa479aec`.
Exact archive SHA256:
`364e750a0ea6da9717d2375f8014a6340da8291c6cd0b25670d46c0b99bbe2f5`.

Stock generation and numbered packaging passed. Extracted native steering and
Memory Map tests passed (5 tests), covering ordered durable updates, real command
cancellation/no duplicate side effect, private prompts, Stop, completion races,
draft/save failures and restart recovery. Actual extracted Chromium passed seven
focused browser checks: ordinary composer ordered updates, held thinking/tools,
private-form return, completion/Stop/provider failure and widget/standalone work
state. Four paired WebGL pixel comparisons showed extra work brightness without
geometry reuploads; per-node periods and pulse durations vary independently.
The exact archive's 8,085-file manifest, inventory, hashes, build stamp and frozen
notes match. Package screening has no unexplained findings; 33 upstream matches
are exact public lock-SRI dependency bytes. Existing source visual/accessibility
and background-review exclusion evidence plus unchanged installer/provider/terminal
evidence are reused, not broadly rerun. The four known vault-owner-trial typecheck
diagnostics remain; no runtime changes were made during release preparation.

Local review and credential-free GitHub payload are prepared from that archive.
Nothing was pushed, published or deployed. Bishop owns outgoing review,
publication/public pointer and Trip's customer-installer guest/LAN delivery.
Tim retains guest and live-model acceptance. Build60 private vault entry remains
unchanged except the explicit private-form return to the composer.

### Source behavior

Foreground owner work now gates decorative random node brightening in both the
optional dock widget and standalone `/mem-map/`. Per-node phases, periods and
pulse durations vary independently. The cheap authenticated activity read samples
existing admitted WebUI turns, not model guesses or memory-use telemetry;
background skill review cannot keep it lit after a reply. Idle geometry, rotation,
accent, batched draws, reduced-motion/static presentation and hidden suspension
remain intact.

The ordinary composer stays available while working. Accepted additions are
journaled in order before aborting native generation/cooperative tools, then
continue through the real Agent at its settled boundary with original context and
completed results retained. One foreground admission spans the chain. Stop does
not continue queued work; no text keyword classifier or automatic side-effect
replay is added. Pending private forms can clear their fields and return to the
composer using **Send an update instead**. Queued updates remain visible and crash
recovery appends them once without inference.

Focused local HTTP/Agent/DOM checks passed (32 selected checks), including native
command cancellation with a single partial side effect, private-prompt steering,
multiple updates, Stop versus steer, completion races, failed admission/draft
retention and both journal/history restart boundaries. The retained TUI
interruption checks and held-background-review exclusion check passed. Actual
local Chromium exercised ordinary composer steering, held thinking/tools,
completion/Stop/provider failure, private-form return, standalone/widget,
reduced motion, hidden/offscreen suspension and Canvas2D. GPU pixel comparisons
show visible extra brightness, independent onset/pulse durations and no per-frame
geometry upload; final shader received a further ten paired brightness checks.
These are offline fixtures, not guest/live-model acceptance. Typechecking still
reports only the four documented `vault-owner-trial.test.ts` diagnostics.

The source checkpoint above is now frozen into the prepared Build61 archive.
Publication and owner installation remain pending with the delivery coordinator;
do not change its frozen inputs or replace the accepted archive.

## Native WebUI vault private entry — release candidate

Vault uses the existing per-turn `privateInteraction` channel of the calling
interface. Native WebUI conversations now open their own ephemeral private
credentials/reset modal; terminal conversations retain the existing controlling-
terminal form, suspension, masking and restoration. No mode detector, owner
switch, model choice or additional vault capability is introduced.

The browser channel retains native authentication/Host/Origin/body bounds and
uses conversation-bound, single-use prompt IDs. Passwords never enter provider
input, transcripts, activity or diagnostics. Cancel/Escape, Stop and shutdown
settle pending requests without saving; drained work can still receive its
private answer/cancellation. Reload reopens pending prompts with empty fields,
not a replayed answer. Usernames remain existing vault metadata.

Focused native HTTP, private-modal DOM and existing conversation-presence checks
pass, as do selected current combined-vault validation/capability/private-stdin
checks. An unnumbered extracted stock package passed actual Chromium mobile
private save/readback, reload, Escape/Stop and privacy checks. The same extraction
passed the existing real controlling-PTY save/SSH/changed-key reset/re-enrollment/
cancellation flow (25 checks, 26 offline provider calls). No live-model or guest
tests were performed. Typechecking retains only the four documented pre-existing
`vault-owner-trial.test.ts` AddressInfo/null errors; retired legacy
`vault-diagnostics.test.ts` cases fail identically against the unchanged generated
baseline and the candidate because their old tool interfaces are retired.

Technical package notes deliberately leave the human-readable release title
pending. Publication, public pointer and LAN/guest delivery remain with the
coordinator; do not change frozen runtime inputs after numbered allocation.

## Foreground feedback and recurrence diagnostics — source candidate

Foreground busy state no longer waits behind effects/filter/history refreshes, and native accepted-admission feedback is immediate. Stale polling responses cannot erase a newer admission. Focused DOM timing/race regressions reproduce the old failures and pass after repair; no owner action is optimistically reported or replayed.

Read-only runtime pending reasons and bounded cause-only startup/observe/Apply diagnostics now distinguish main/tool/mod drift, invalid saved state and reload failure without exposing settings values. Response size failures distinguish answer/reasoning/frame/wire/body without changing limits or cancellation. Native drift, Apply, privacy and HTTP boundary checks pass. Retained incident evidence does not establish the historical Admin-save-only startup cause or every reported hang; these remain explicitly unknown, not refuted by stock fixture passes.

Source checks precede canonical build allocation. No divergent reservation or redundant unnumbered package is produced; exact-package qualification and owner live acceptance remain pending after the allocation handoff.

## Review protocol and streamed-response accounting — source candidate

The skill-review harness now matches the providers' reply-action envelope. A dedicated read-only review mode validates the proposal structure and permits at most two corrections of completed malformed responses within the original review deadline; transport failures and owner actions are never replayed. Skill publication, cancellation and partial-save safeguards remain enforced. Native offline HTTP/Codex regressions retain malformed fixtures and verify correction, exhaustion and actual skill readback.

SSE metadata no longer consumes the decoded-answer budget. Independent answer/reasoning/frame limits and a finite transport limit preserve bounded generation, with an explicit size-limit failure instead of a generic parse error. Focused real HTTP tests cover framing overhead, each size boundary, repetition, cancellation, incomplete responses and no replay.

The working pendant now includes this runtime's admitted background reviews, with an owning-conversation review status that does not block Send or pretend a foreground turn remains active. Native lifecycle and DOM tests exercise active/completed transitions. Fresh-login and repeated-start fixtures cover login-off defaults, preserved saved choices, onboarding and legacy timezone state; the historical Admin-save-only startup report remains unreproduced and is not claimed fixed. General intermittent hanging and live-model/browser acceptance remain open. No build allocated, package produced or installation changed in this source slice.

## Turn failure source repair

Ordinary HTTP and Codex generation has no implicit two-minute deadline. Explicit job deadlines, owner Stop and shutdown remain effective; HTTP connection establishment and Codex readiness/RPC acknowledgments stay bounded. HTTP owns its dispatcher so transport header/body timers do not silently impose another generation limit. The already-locked Undici version is now an explicit runtime dependency.

WebUI turn failures expose closed, payload-free causes (timeout, connection failure, HTTP status, invalid response or provider rejection), retain completed-action/uncertain-effect warnings and never automatically replay failed requests. Unknown local failures remain explicitly unclassified. Provider/model choices, prompts, memory and Memory Map are unchanged. Source-only candidate; package/publication and installed owner acceptance remain with the delivery owner.

## The Memory Stack update — source candidate

Memory/Dream rewrite plus Memory Map are implemented. Core/unfinished context, immediate tentative notes, contextual recall, resumable tool-using Dream through HTTP/Codex, linked Cortex publication, source-backed reconciliation and structured importance are covered by focused native tests. Memory Map provides the optional dock widget and authenticated `/mem-map/`, real inventory, stable overlaid layers, accent-only effects and no visible copy.

Dense physical-GPU browser check retained 23,564 points and 29,560 edges at full 1440×900 resolution, averaging 57.4 actual draws/sec on AMD Raphael integrated graphics after removing the former 20-fps cadence limit. Software SwiftShader remains much slower; adaptive backing resolution and Canvas2D fallback are available. Final package qualification and publication/delivery are pending. These are synthetic execution checks, not a live-model semantic-quality benchmark. Owner visual appearance is accepted; owner installed feature tests remain separate.

## Historical Build56 source handoff

## WebUI startup and unified settings — source only

Based on public main `097d6aead637d7b387110f3cf8a7f75370c5e806`; Polish Patch 1 behavior is retained. No following-build name or number is assigned here.

- Reproduced the exact first-turn saved-settings refusal with valid legacy timezone state: the native Clock launch migration changes the main configuration, although Clock reads that setting live. The runtime fingerprint now classifies confirmed timezone with the other live-read inputs. Provider, registry, per-tool and invalid-settings admission guards remain enforced. Fresh saved stock already passed before this correction; no claim is made that every possible first-load refusal has the same cause.
- One accent-colored **Save changes** action collects ordinary Admin drafts, including the native provider/model/key draft, and validates their original revisions before one native configuration transaction. It then uses the existing admitted-work drain/runtime replacement. Unchanged forms are neutral/disabled; conflicts, validation failures and saved-but-not-applied outcomes retain drafts. A repaired failed runtime pins current tool bytes on explicit retry.
- Native service setup starts another runtime immediately. Selecting it in this running WebUI explicitly blocks the entire save before persistence and retains every draft; the owner can deselect it or stop this instance and use native terminal setup. No competing service, implicit handoff or false service-success report is introduced. Password rotation/reset and the separate layout editor remain explicit operations.

Focused native tests cover fresh/migrating startup, repeat launches, genuine pending/invalid settings, unified save/validation/conflict, real offline provider discovery/staging, service refusal/deselection, apply failure/repair, native drain, access/mod choices, sign-in retention and Origin denial. Existing provider-reuse, login/access, effects and shared-runtime checks were reused/run as affected. A visible development browser exercised combined save, reload, neutral/accent appearance, validation/conflict retention, saved-but-unapplied failure/repair and a native CLI process restart followed by an actual offline turn without Admin Apply.

Known public-base failures remain separate: `npm run check` reports the same four `vault-owner-trial.test.ts` AddressInfo/null diagnostics; the existing HTTP reload case in `webui-admin.test.ts` fails its broad `run-command` substring assertion on both base and changed source. Neither is reported green or repaired by weakening its assertion.

This is a source handoff, not a package/publication/delivery claim. Bishop owns integration, global allocation and publication. No guest changes are part of this slice. The unnamed following build still needs its owner-selected human-readable name before final release notes.
