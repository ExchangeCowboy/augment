# Native browser runtime

The WebUI uses the same `Agent`, provider adapters, Tools, startup-enabled Mods,
Skills and native session persistence as terminal chat. It is not a second agent
loop. Terminal launch does not start this listener.

## Durable owner state

- Conversation metadata and text drafts live beneath the selected data root's
  `memory/webui/`. They are shared by signed-in browsers of this instance, not
  browser-local records. Draft saves and metadata changes use separate revisions;
  conflicting tabs receive 409 and retain their unsaved text. A recovered draft
  is never submitted automatically. Native history retention still depends on
  the configured session-persistence mod; disabling Remember is not overridden.
- `/api/sessions?search=…&archived=true|false` searches titles and native visible
  history. Archive hides a conversation without stopping its work. Rename and
  archive use `/api/sessions/:id/metadata` with its current revision.
- `/api/presentation` exposes only name, accent, revision and the exact TUI skins.
  Writes reuse native config parsing, comment-preserving serialization and the
  compare-before-write configuration transaction. Provider/auth/mod settings are
  not reset. Display names remain separate from stable agent IDs. Admin offers
  only named skins, not a separate accent picker; an existing arbitrary saved
  color remains available unchanged. Pendant and working/unread row glows and
  selection borders follow that skin, with static glows under reduced motion.
  The original unlayered pendant PNG (including its orange gem) is unchanged.
- `/api/effects` and `/api/widgets` retain their independent revision contracts.
  Missing or unset effect selection resolves to Mixed Symbols, 800 ms. Explicit
  Clean/Binary/Mixed choices survive. Legacy Orange renders Clean symbols using
  the current skin; reading old preferences does not rewrite unrelated values.
  Default layout is Conversations/chat/Activity. Left/right collapsed preferences
  are saved independently on this agent and shared across browsers. Responsive
  clamping never overwrites those preferences. Agents and Backchatter remain
  available in the layout editor. Ordinary splitter drags/keys save; editor
  changes retain explicit Save/Cancel.
- Reading position and bottom-follow intent are per conversation in this tab's
  session storage, surviving Admin navigation and reload. Layout restoration uses
  the recorded intent, not temporary resize geometry, and yields to user input.
- Existing `agent_name` supplies one runtime-owned instruction (for example,
  `Your name is Ada.`) in the
  loaded augment.md context. Names are resolved before model dispatch; custom
  identity, soul/user prose and other owned blocks are not rewritten. An absent
  or empty configured name adds no invented name instruction.
- Shift-click or Shift+Enter toggles a pin without opening the conversation.
  The conversation menu offers the same action. Search filters both groups;
  archived chats are excluded from the pinned group. Pins use the normal
  conversation metadata and revision checks, not a second store.
- Open the scale beside the chat for provider input/output and recent runs.
  Cached input is already included in input. Missing counts are not zero.
  CTX is the latest prepared character count relative to the configured
  compaction threshold, not the model's token limit. Older runs may not have
  those readings. The activity panel also has the detailed usage ledger.
- On the first send the pendant recedes behind the conversation. Only the
  selected chat's admitted work lights that stone. The header still reflects
  work across chats. Reduced motion keeps the signal without movement.
- Backchatter shows newest exchanges first. Scroll down, or focus the list and
  use Page Down or End, to fetch earlier records. New arrivals keep the current
  record in view. View exchange isolates a task; All exchanges clears the filter.
- The activity panel lets you pause the wave and opt into a browser-local
  chime for successful replies when this tab is hidden or lacks focus.
  Sound needs a user gesture and browser permission to play audio.

## Updates while working

The ordinary composer remains available during a foreground turn. Send an
addition, correction or replacement in ordinary words; no special keyword is
required. Accepted updates are durably ordered before cancelling the current
provider generation/cooperative tool. At its settled boundary, the native Agent
continues with the original history, completed tool evidence and all queued owner
messages. Interrupted previews are marked unverified; side effects are never
replayed automatically. A noncancellable operation must settle before continuing.
The dedicated Stop button cancels without starting a continuation.

Pending updates remain visible as **queued update** until the boundary. They are
journaled in conversation metadata, transferred into native history once, and
retained without automatic inference after a process restart. Failed admission
retains the draft and does not cancel the original work. Queues are bounded at 32
pending updates per conversation. The existing same-origin, capacity, draft
revision and cooperative shutdown admission checks still apply.

A pending private vault form has **Send an update instead**, which clears its
private fields and returns focus to the ordinary composer without sending those
fields or cancelling on its own. Sending the update then cancels that pending
private request through the native turn signal. Escape/Cancel and Stop retain
their existing cancellation behavior.

## Authentication and shutdown

Login is disabled by default for new installations. Updates preserve explicit
choices and the historical login requirement when an old file or setting is
absent. Admin's **Require Login Password For WebUI** switch
writes the single `require_password` boolean in `config/webui.toml`; direct config
edits use the same authority. When false, both conversation and Admin routes are
available without sign-in to anyone who can reach the private listener. There is
no separate Admin password wall. Private binding, Host/Origin, same-origin JSON
and request safeguards remain enforced. Credential bytes are retained privately.
Switching requirements revokes existing sessions; enabling through Admin gives
that enabling browser a new signed-in session, including fresh/bootstrap cases,
so it can set/reset its password before signing out. Fresh bootstrap credentials
remain in the existing protected local initial-password file until changed/reset.
Disabling login disables password controls and password writes.

Owner cookies remain HttpOnly and SameSite=Strict with an absolute expiry. Only
SHA-256 bearer digests, expiry and a credential fingerprint are stored in the
owner-only `config/webui-auth/sessions.db`; no raw cookie is written. Unexpired
sessions survive a supported process restart. Logout deletes its digest. Change
requires the current password; Reset authorizes through the current signed-in
session. Both use native scrypt and the config write transaction, preserve that
session and revoke other sessions. Handled session-store failures restore the
previous credential. An abrupt crash between credential and session publication
fails closed on restart and may require signing in again. Credential values never
enter model context, Activity or responses. This is a private-LAN surface, not a
public-Internet authentication design. References below to authenticated/owner
routes use this same admission policy, including the explicit login-off mode.

`WebUI.close()` retains explicit interruption behavior. `WebUI.drain()` refuses
new mutations, waits for accepted turns to finish and save, then closes. The
native `webui` CLI registers the same cooperative updater receipt as other native
consumers and uses drain on normal shutdown. This does not authorize stopping an
unregistered legacy or foreign-owned service; the updater must still refuse it.

Private vault entry uses the calling interface's private form: native browser
modal or supported controlling-terminal form. Protected credential consumers are
unchanged; passwords must never be entered in ordinary chat.

## Owned images, generated files and deletion

`POST /api/sessions/:id/uploads` accepts exactly one multipart `image` file (or
raw image bytes with an exact image Content-Type). Authentication and same-origin
admission precede decoding. PNG/JPEG/WebP only: 8 MiB input and normalized output,
8192px per side, 16 million pixels, no animation. Sharp fully decodes and
normalizes to metadata-free PNG. Opaque UUIDs and private 0600 SQLite blobs live
in `memory/webui/media.db`; nothing is published under static assets. Each
conversation is bounded to 128 blobs/64 MiB; each draft/send to four images.

Draft GET returns `revision`, `text`, `images` descriptors; POST takes the current
revision, text and image-ID array. Native picker, clipboard and drop never send
automatically. Preview/remove/fullview use authenticated owned media URLs.
Sending takes `message`, `images` IDs and optional `draftRevision`, including an
empty message for image-only input. Admission persists the real native Entry
before inference and clears only the matching draft. Removing a draft image
disposes its unreferenced upload. Explicit unreferenced media DELETE is supported;
unattached uploads older than 24 hours are pruned on startup. Conversation deletion
disposes all its media, including unpublished uploads and generated snapshots.

Image admission requires image-capable native persistence (currently Remember).
It returns 422 and retains the draft rather than silently accepting restart-lost
images when Remember is disabled; the owner choice is never changed. Native
memory saves immutable opaque image references alongside existing message IDs,
not paths, image bytes or invented descriptions. Subsequent Agent turns, native
reload and compaction retain those references and resolve the owned original
pixels at the provider boundary. Missing bytes or cross-conversation references
fail closed. Context accepts up to 32 image references, then explicitly refuses
rather than silently dropping images.

The HTTP adapter uses actual Chat Completions `image_url` data URLs plus labeled
entry/opaque-ID associations. Since compatible services have no universal model
capability catalog, `[provider] vision = true` is an explicit operator declaration
for the configured model; absent/false is unsupported. Existing text-only request
shape is unchanged. Codex uses native `model/list` selected-model `inputModalities`
and native `turn/start` `{type:"image",url:"data:image/png;base64,…"}` inputs.
Missing capability metadata fails closed. Neither adapter logs image contents,
uses filename inference or falls back to another model/provider.

The Agent can create output beneath
`workspace/web-artifacts/<conversation-id>/`, then return full-line
`MEDIA:/absolute/path` or `FILE:/absolute/path`. These are transport directives,
not links to arbitrary files. Literal fenced code is preserved. The server pins
Linux directory descriptors while descending with no-follow flags, rejects
symlinks/hardlinks/nonregular/oversized files and out-of-root paths, and snapshots
accepted bytes into the owned blob store. Allowed output types are the validated
images above, UTF-8 text/CSV, parsed JSON and header-checked PDF. Nonimages are
download-only, with nosniff/CSP/attachment disposition. Failed deliveries are
explicitly unavailable; browsers never supply a filesystem path. Generated images
also enter native history as owned image references for subsequent turns.

`GET /api/sessions/:id/media/:opaque-id` is authenticated and conversation-scoped;
`?download=1` requests attachment disposition. Images render inline with fullview;
file cards download exact snapshotted bytes. Subsequent changes to a source output
file do not change a previously delivered artifact.

Conversation DELETE requires JSON `confirm` equal to the exact ID and current
metadata `revision` and `draftRevision`. UI confirmation describes native memory
consequences. Busy turns refuse deletion; archive still does not stop work.
Deletion invokes the native persistence adapter's removal lifecycle, including
Remember source/derived-memory tombstones and existing Dream/proposal cleanup,
and removes review evidence, usage, drafts, blobs, output directory and metadata.
External copies and already learned skills cannot be recalled. A durable deletion
intent prevents resurrection if later cleanup fails; restart completes that exact
pending intent before admitting requests. Unsupported removal adapters refuse
rather than hiding metadata over a dangling native store.

## Configuration, Activity and service lifecycle

Admin has one **Save changes** action for its ordinary settings drafts: name,
skin, effects, HTTP image capability, native access policy, login requirement,
Mod selections and the provider/model draft. Changed settings enable the button
in the selected accent color; unchanged settings leave it neutral and disabled.
One `/api/settings` snapshot validates every field and original revision before
using the native compare-before-write configuration transaction. Validation or
conflict saves nothing and retains the page drafts. The native transaction stages
the whole set and recovers handled I/O failures; it is not a crash-proof multi-file
filesystem transaction. Password rotation/reset and the separate layout editor
remain explicit operations, not ordinary configuration drafts.

The provider/model form remains an owner-only adapter for `runConfig`, with the
terminal's real provider-first choices, configured reuse vs explicit Codex device
sign-in, native catalog discovery and private-key file transaction. Its completed
configuration/key changes are staged in runtime memory until Save changes, rather
than independently persisted. Model-only reuse preserves the connection/key source.
Only presence/source metadata is returned for keys; private answers never enter
browser storage, transcripts or Activity. Device sign-in exposes only the bounded
provider URL/code, not raw subprocess output. External provider authentication can
complete before saving and is not undone by cancelling the configuration draft.
Refreshing resumes the runtime-owned step/draft without retaining answered secrets
in the page; process exit loses an unsaved provider draft.

Service setup is not silently discarded or started beside the running instance.
The native setup action starts Augment immediately and can compete for this instance's
listener/owner lock even after a turn drain. This WebUI has no safe process handoff. A selected service-setup draft therefore
blocks the entire save before persistence, with all drafts retained. Deselect that
explicit choice to save ordinary settings, or stop this instance and use native
terminal setup. The browser does not install a replacement service or perform an
implicit process-exit handoff.

HTTP image capability remains an explicit `provider.vision` declaration for the
configured model. Codex capability comes from its actual selected-model catalog.
Config writes retain unrelated settings, identity, mod choices and comments.
Mod drafts require the original saved revision and valid native package choices;
selected drafts do not change disk or the running set until Save changes. Mods use
named right-aligned switches; their footer shows pending/applying/failure state,
not routine provider/model chatter. Provider details remain in Configuration.

Security's five-level slider writes the existing `[access]` policy through the
same native transaction and admitted-operation lock as `/permission`. Level 4
exposes native comma-separated `paths` and read-only `exclude` values; changing
levels preserves custom inputs. No second WebUI policy exists. Level 5 remains
unrestricted only within the existing OS account's rights, without automatic sudo.

After persistence, Save changes freezes new mutations, drains admitted HTTP saves
and Agent turns, then
reconstructs the effective provider/settings and frozen ModRegistry. It preserves
the listener, authenticated cookie and draft/history ownership, without killing
or changing another CLI/A2A process. Explicit Stop still works during the drain.
Runtime revision/state/errors distinguish pending, reloading, ready and failed.
The read-only runtime response includes closed `pendingReasons`: main settings,
native tool settings, mod choices, invalid/unavailable saved settings, or a failed
reload. When Diagnostics is enabled, bounded `runtime_state` records retain
startup, observed state changes and Apply start/outcome with those cause flags,
revision and active-turn count. Failed Apply adds the existing sanitized error
category/fingerprint/frames. No configuration values, input hashes, prompts or
provider payloads are logged; a missing historical snapshot cannot be reconstructed.
Saved runtime changes (including external CLI/config edits, Mod choices and the
active registry's native per-tool TOML files) are checked during polling and again
at turn admission. Tool-setting edits participate in revisions and are rechecked
while applying; they are not silently hot-loaded. Pending settings block new
turns until Save changes applies them; already admitted work finishes unchanged.
Presentation, onboarding and Clock's confirmed timezone are read live. In particular,
Clock's valid legacy timezone migration at launch must not falsely mark the provider
or registry stale. Invalid live settings still fail native parsing/admission. Ready means settings
are applied, not that a provider has answered a model request; connection checks
remain on the native send path and never select a fallback provider. An explicit
`webui --model` launch override is reported separately; Save changes uses the saved model.
Persistence and application are separate outcomes: the UI reports saved-but-not-applied
on reload failure, retains drafts and allows an explicit Save changes retry after repair.
The retry pins current tool bytes, not the prior failed observation. Hooks
may have partially run on failure; no work is replayed automatically. Other
terminal/A2A consumers retain their current settings until their normal relaunch.
In-process Remember disable retains loaded history without new native recording;
reenabling preserves the original nonenumerable message identities. A recorded
conversation cannot be deleted with its native store disabled: reenable it and
Save changes so source memory is disposed, rather than just hiding browser metadata.
Disabled Remember still does not promise history across a complete process exit.

Tool-use records and verified skill-created/updated notices appear only in
Activity, not in conversation messages or tool-progress banners. Activity-only
updates do not rebuild the chat DOM or change its reading/follow position. Skill
notice IDs remain durably deduplicated after the visible ring evicts them; these
IDs are delivery bookkeeping, not skill-usage tracking.

Background review failures also appear in Activity, including quiet/restart
reviews. They identify the failing stage, allowlisted validation cause or curated
provider/OS category/status, evidence fingerprint, recovery action and pending
retry disposition. Arbitrary exception text, provider responses, proposed skill
contents and private paths are not retained as diagnostics. Verified saves are
reported as they commit, even if a later change fails; remaining proposals and
review evidence stay pending. Cancellation/foreground admission/another active
review are normal deferrals, not failures. A later activity or launch can retry;
there is no idle failure loop or owner-task replay.

Admitted background reviews light the same working pendant as foreground WebUI
turns; the owning conversation shows **Reviewing skills** without disabling Send
or exposing Stop for an already-completed turn. Quiet timers and deferred reviews
are not active work. This reports only reviews owned by this process, not inferred
activity in unrelated CLI/A2A processes. Foreground busy metadata and controls are
rendered before optional effects/filter/history refreshes. A successful native
turn admission updates Working immediately; an older polling response cannot
overwrite that newer admission. Neither merely clicking Send nor a rejected
admission is reported as accepted work.

The isolated reviewer uses the advertised reply-action envelope with a JSON
proposal in its message. Only a completed malformed read-only proposal can receive
up to two bounded corrections within the original 60-second review deadline.
Transport failures are not replayed, no owner task tools are available, and skill
syntax/ownership/conflict/publication checks still run before saves.

HTTP streaming accounts for the decoded answer separately from repeated SSE
metadata: answer, reasoning and individual frames retain 2,000,000-byte bounds;
the whole streamed transport is bounded at 64,000,000 bytes. Nonstreamed bodies
retain the 2,000,000-byte bound. A size refusal now names that boundary rather
than reporting a generic malformed response. The public error and closed diagnostic
`limitBoundary` distinguish answer, reasoning, frame, wire and nonstreamed body;
no limits are raised by that classification. Completed actions and uncertain
effects retain their no-replay warnings.

Actual curated tool evidence lives independently in private
`memory/webui/activity.db`: at most 100 records/32 KiB per conversation. Only the
existing input/result/error allowlists are retained, with bounded recursive
projection and credential-pattern scrubbing. Private vault/login payloads are
omitted; protected process-input consumers retain their native redaction. This
is not hidden reasoning or an arbitrary tool/config dump, and scrubbing is not a
universal detector of unknown sensitive text. Incomplete tool completion after a
process stop is labeled unconfirmed, never invented.

Vault private entry uses the calling interface's existing private-interaction
channel: native terminal forms remain unchanged, while WebUI turns display a
private modal in their owning conversation. The separate authenticated,
same-origin `/api/sessions/:id/private-entry` channel carries only ephemeral
prompts and direct owner answers, never chat messages, activity or model input.
Prompt IDs are single-use and turn-bound; wrong-conversation/stale answers fail.
Escape/Cancel saves nothing. Stop/shutdown clears the pending request; reload
can reopen an unfinished prompt with empty fields, never replay an answer.
Runtime drains still permit answers/cancellation for already admitted work.
Passwords are masked and fields are cleared on submission, closure or lost
connection; no browser storage is used. Usernames remain existing vault metadata.

Normal configured `daemon` and commissioned `serve` services include the WebUI,
unless `webui=false`; terminal chat never creates another listener.
An idle listener is not a foreground-owner lease: startup/reload hooks and admitted
turns hold exact WebUI leases, while idle services permit queued A2A work. Startup
recovers only those named WebUI leases behind the exclusive writer lock, never
another terminal owner or an inbound worker. Unconfigured
service setup is rejected before manager changes, and unconfigured daemon output
states why the WebUI is unavailable. Service installation reuses only an exact,
hash-registered owned unit plus matching manager fragment; changed/unregistered
legacy units remain guarded. Native service consumers use cooperative updater
receipts and drain browser work on normal shutdown. No manual second unit is
needed. Systemd boot/logout persistence and the exact extracted installer remain
package acceptance boundaries, not claims established by injected manager tests.

Offline transport/browser tests are not representative live vision-model
reasoning acceptance. Use independently authorized fixture credentials for that
separate gate; never copy owner authentication or infer support from a preview.
