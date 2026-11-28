# WebUI technical notes

See [AGENTS.md](../AGENTS.md) for development/testing rules. Candidate and historical labels below describe technical design history, not new review/deployment requirements. Addresses are synthetic examples.

# Native WebUI — private LAN V1

## Configurable text effects — current local candidate

The authenticated app now uses reusable `assets/reveal.js` viewport canvases,
not replacement text or a fixed pseudo-element. Clean DOM, native wrapping,
selection/copy, accessible names and final colors remain unchanged. Initial
visible history is snapshotted once after layout/scroll placement; offscreen
history and conversation switches are baselined, never enrolled on scroll.
New user bubbles appear before HTTP acceptance. Native reply previews are
transient, polled short arrival batches; only new rendered suffixes decode,
including Markdown delimiter completion. Marker selection is bounded and collision-safe;
exhausting eight candidates leaves final text resolved rather than replaying a prefix.
Provider correction is not an append.
Previews never enter saved history, metadata, compaction or model input.

Headers, labels, panel contents, menus, tooltips, notifications and evidence use
the same engine. Stable logical text slots avoid replay on ordinary rerenders
or counter/clock updates; deliberate menu/dialog/panel reopen explicitly replays
visible content. All text in a group shares one total duration. Side panels
slide on deliberate reopen while overlays follow actual native glyph geometry.
Reduced motion immediately clears/skips decoding and panel slide. Composer,
placeholder, typing/paste/edit controls are excluded. Login/auth is unchanged.
Custom title tooltips preserve their accessible description and final text.

Admin → Effects has Text Effects (on by default), Clean & Random (default),
Mixed Symbols, Augment Orange and Binary (0/1), plus integer duration50–3000ms
(default200). Orange affects temporary glyphs only. Type and duration stay
visible, grey and disabled when off. Save Effects applies without restart;
open chat clients refresh instance settings with their normal poll.
Authenticated GET/POST `/api/effects` uses existing Host/Origin/JSON/login/body
guards and exact-key validation. Independent revisioned serialized atomic
replacement in `memory/webui/effects.json` (0600) avoids overwriting widget edits;
stale saves409, failures retain the draft. This is handled-I/O single-file
replacement, not crash-proof/fsync durability. No new dependency or remote rollout.

Reusable API: `AugmentReveal.reveal(element,{key,from,baseline,force})`, `panel`,
`configure`, `clear`, `start`. Widgets should supply stable semantic keys through
`data-reveal-key` (or existing widget/record IDs), and use force only for deliberate
reopen. Native editing controls and `data-text-effects="off"` opt out. Visible
membership and deadlines are frozen; resize/scroll track only enrolled ranges.
Each overlay bounds work to4000 visible nonspace glyphs and12000 enrollment steps;
coarse range rejection avoids scanning every offscreen character of long history.
Excess text stays clean. Optimistic messages reconcile against a fresh target-history
snapshot, not the last selected conversation, including delayed successful admission.
Normal canvas-unavailable environments fall back to immediate final content.

Evidence, candidate limitations, exact artifacts and source recovery:
[text effects report](../testing/results/text-effects/REPORT.md). Final independent
specification closure, quality review and artifact verification are recorded there;
earlier widget candidate/pending statements below are historical. The preceding
widget release was accepted/deployed on .35/.36; this upgrade is local-only.

## Current contract

### Docked widgets, scoped full communication and cosmetic reveal — local correction candidate

- **Docking:** `assets/dock.js` owns a binary split tree with exactly one permanent
  Conversation widget containing BOTH transcript and input. Default Backchatter is
  top left, Agents/Conversations below it, Activity right. Every panel tiles without
  floating overlap; removing a leaf collapses its split. Drag into a target's top/
  bottom half inserts above/below it. Shared dividers redistribute adjacent space.
  Admin → Widgets → Edit Widget Layout closes Admin and opens actual handles/drop
  targets plus add, safe remove, Save Layout/Cancel/Reset to Default. Labeled Move
  selectors plus a button provide keyboard/touch alternatives; separators support
  arrows/Home/End while editing. Chat cannot be removed. Reset edits the draft;
  only Save commits. A failed Save preserves edits. Cancel does not write. Add
  inserts at the actual workspace top-left as a new tiled root, not beside Chat.
- **Persistence:** authenticated GET/POST `/api/widgets` uses the same exact
  Host/Origin/JSON/body/login boundary. `widget-settings.ts` validates exact keys,
  known unique widget leaves, chat presence, tree depth≤5, ratios0.1–0.9, safe integer
  revision, bounded agent IDs and appearances. Serialized writes under the existing
  exclusive WebUI owner lock atomically replace `memory/webui/widgets.json` (0600).
  Revision conflicts return409 rather than overwrite another browser. This is
  single-file handled-I/O atomic replacement, not a multi-file/fsync crash promise.
  Preferences survive server restart and independent browser/machine sessions.
  Responsive clamps and temporary side collapse do not save or replace desktop
  ratios. Layout/appearance is NOT localStorage; selected chat, drafts/unread and
  Activity expansion retain their existing distinct semantics.
- **Appearance:** Agents displays a boxed badge then the full configured name,
  including configured never-contacted peers without probing them. Right-click or
  the labeled ⋯ action opens the same accessible native modal. There are exactly
  sixteen server-validated colors and a1–2 ASCII letter/digit abbreviation (A,A2,B).
  Appearance is saved server-side and reused for assistant author and A2A badges.
  The wordmark menu still selects only the local agent; no peer access is granted.
- **Space and tabs:** assistant/user articles max920px, composer max960px while
  the dock uses available workspace. The owner corner reference
  the reference artwork supplies the45-degree
  inner cuts, thin orange themed edge and no-visible-text chevrons. Collapsed
  chevrons point inward, expanded reverse; glow is steady, not breathing. Clipped
  controls have an interior keyboard-focus fill and accessible labels/hit targets.
  Left/Right arrows toggle sides only outside editing, selections, dialogs,
  editable/native controls and ARIA controls. The separate Activity button is gone.
  Narrow views initially reclaim both sides; tabs restore tiled stacked regions,
  not floating overlays. Desktop preferred ratios remain unchanged.
- **Full Backchatter:** authenticated GET `/api/backchatter?before=<sequence>&limit=<1..100>&taskId=<optional>`
  is read-only. `app/webui/communications.ts` opens existing SQLite query-only,
  checks local identity/path and never initializes a DB, provider, listener or
  task runner. Stable local autoincrement sequence and dedup IDs support newest-
  first keyset paging of ALL captured records; times are local display of actual
  recorded instants, or absent for legacy content. No global clock ordering claim.
  Native store admissions/results/state/cancel and outbound sends/receipts/get/
  cancel/error paths retain full participant communication in `data/a2a/a2a.db`.
  A separate versioned full-message projection also retains deliberately approved
  channel requests/continuations/replies/meaningful states at every authorized
  member. Each origin is retrieved directly under existing directed credentials;
  imported records cannot relay another origin. Private execution briefs and
  unrelated exchanges are not implicitly broadcast: `channel` plus complete
  deliberate `publicText` selects the shared request, separately from private task
  input. Private continuations do not inherit old shared scopes.
  Authenticated passive POST `/communications/sync` uses at most100 chunks and a
  200,000-byte content budget per page (validated envelope≤256,000 bytes), exact
  Unicode/multiline assembly/digest checks and transactional durable cursors.
  Partial messages are not displayed as full messages. The original short journal
  remains routing/status evidence, not the full-content store. Existing A2A service
  sync and the independently scheduled WebUI lifecycle ingest completed output
  without model GetTask; UI read/refresh/paging never performs network actions,
  ACKs, sends, inference or task replay. Restart resumes cursors.
  Actual permitted teaching instructions, substantive incompatibility/refusal and
  eventual restricted demonstration response are captured at both application
  boundaries. Optional existing approved `channel` on native teaching deliberately
  shares these with that channel; omission keeps teaching participant-only. Exact
  recipient-local permits/tool restrictions/no-replay still apply. Internal peer
  decisions/tool evidence, credentials and unrelated owner context are excluded.
  Historical overwritten/missing content is not invented; retained legacy full
  content is seeded by producers only, with unknown original time. Current
  configured channel membership is checked in addition to the durable projection.
- **Authentic links:** a compact badge/name link appears only for a real native
  A2A send whose persisted tool result reports received/taskId. It opens the relevant
  read-only Backchatter task exchange, temporarily restoring a removed panel when
  necessary. No generated handoff sentence or invented activity is added.
- **Reveal:** new assistant content briefly receives a generated nonselectable
  glyph veil. Underlying Markdown/DOM/model/transcript content never scrambles;
  selection-copy equals clean native text even during the veil. Identity is
  once-per-message within the page, historical page loads are baselined, and a
 420ms deadline prevents layout rerenders/resizes extending or restarting it.
  Reduced-motion skips it. Existing busy row/pendant breathing remains separate.

### Prior working presence and message-time baseline


Busy conversation rows have a breathing orange edge/glow (2.4 seconds); completed
unseen successes retain the distinct steady orange edge/glow until selected. The
main pendant breathes while **any WebUI conversation** has an admitted active turn,
even when viewing an idle conversation or hiding the sidebar. It clears only when
the last native turn finishes, fails or cooperatively interrupts. Browser polling
is 700ms and pauses while hidden; reconnect/refresh reconstructs current activity.
Reduced-motion preference disables both animations but preserves static orange.
Unselected titles remain grey; selected titles remain orange.

This is not a daemon-wide activity detector. The native WebUI active-turn map is
authoritative for browser turns. Existing SessionGate owner leases describe open
sessions (including idle prompts), and worker leases can be abandoned/uncertain;
neither provides reliable complete CLI/A2A/Backchatter busy status. No inference,
peer discovery, listener or new observer was added for those deferred surfaces.

New WebUI user inputs record a real UTC timestamp at durable admission; final
provider replies record their actual production time, only if the native Agent
delivers that exact reply into history. The metadata is an optional `messageTimes`
array in existing `memory/webui/<id>.json`: history index, SHA256 of role+content,
and ISO instant. `app/webui/message-times.ts` decorates authenticated session-detail
responses with `recordedAt` only for matching records. Raw Entries, providers,
compaction input, transcript hashes, experience indexing and CLI paths are unchanged.
No parallel message journal or shared native Entry schema was introduced.

User times persist before HTTP202/provider readiness. Reply times are published
only after final metadata save; failed saves retain the previous durable set.
Storage errors/crashes can leave an untimed reply or input with explicit existing
turn uncertainty; transcript+metadata are not a multi-file/fsync crash transaction.
No historical backfill is attempted. Old untimed entries and native error/decision-
limit guidance without a captured provider reply remain unlabelled. Changed records
do not inherit an old time if their index/role/content fingerprint no longer matches.

Times stay on the existing author-label line, using browser-local hour/minute
(locale-appropriate 12/24-hour format). Native `<time datetime>` plus a full local
date/time tooltip and accessible label retain the exact instant. Reload and another
browser timezone change formatting, not the stored time. Message padding, indentation
and vertical spacing are unchanged.

Current local suite: **366 passed / 3 expected Windows skips / zero failures (369)**;
check/offline demo pass. Real offline native Agent/Tools/DemoProvider Chromium flows
pass on source, stopped-refreshed installation and an extracted five-file delta
over the exact previous installation. No live-model or new remote acceptance claimed.
Exact manifests, fixtures, tests, limitations and recovery:
[presence/time report](../testing/results/webui-presence-time/REPORT.md).

The browser surface is part of Augment: Node HTTP, local HTML/CSS/JavaScript,
existing Agent/providers/tools and bundled Codex **0.170.0**. No new packages,
external service, CDN, tunnel or proxy. Conversation stays primary; Admin is a
separate page. Sliding independently scrolling panels, system typography and the
owner's graphite/silver/orange pendant remain. Logo source:
the reference artwork; shipped SHA256
`af8c6d31d657a0e66939f4badce96b9b63be300e2d0aa449092cee62a14aa59d`.

`webui = true` is the stock top-level main config default; omitted also means true.
**false prevents the dynamic server import**, credential bootstrap and listener.
`augment` / `augment chat` attempts one listener, without breaking the console if
it is already occupied. `augment webui` is the native headless service command;
it requires no terminal input. `augment webui --demo` uses the existing offline
DemoProvider through the actual Agent/tool dispatcher. Help, setup, prompt-only,
ordinary --demo, voice, dream and A2A-only commands do not start the browser.
Provider/model/login environment and existing launcher credential loading remain
unchanged. The separate A2A listener/forwards are not a WebUI access path.

## Private binding and authorities

Create-only `config/webui.toml` defaults:

```toml
bind = "auto"
allowed_hosts = []
session_lifetime_seconds = 28800
```

Port is **9007**, not a configurable public listener. Programmatic tests can use
an ephemeral port. `auto` selects a unique RFC1918 IPv4 on Linux's default-route
interface; on platforms without that route source it requires a unique private
address. Ambiguity fails visibly: explicitly set the intended private IP. Docker
and unrelated private interfaces cannot win over the default-route interface.
Only RFC1918 IPv4 or explicit `127.0.0.1` is accepted. No wildcard, public IPv4,
IPv6 or DNS bind. The bound IP and actual port are always an accepted authority.

Allowed aliases are explicitly configured exact lowercase **host:port** values:
Example peer A: `bind = "192.168.100.21"`, `allowed_hosts = ["peer-a:9007"]`;
Example peer B: `bind = "192.168.100.22"`, `allowed_hosts = ["peer-b:9007"]`.
No DNS changes are made by the application. IP URLs work without aliases.
Host is validated structurally, duplicate Host rejected, then matched to this
static set. Missing, malformed, public numeric, zero-padded-port, trailing-dot,
uppercase or unconfigured authorities fail. Every supplied Origin must equal
`http://` plus that **already-validated exact incoming authority**, including port.
Every mutation additionally requires Origin, same-origin Fetch Metadata when
supplied, and `application/json`. No CORS, forwarded-host trust or Host reflection.

## Single-owner login

The first enabled launch automatically generates a random 192-bit initial owner
password in `<dataRoot>/config/webui-auth/initial-password` (**0600**), inside a
**0700** directory. Only the pathname is printed. Node crypto scrypt derives a
salted 64-byte hash in `credential.json` (**0600**); no auth dependency or external
service. Existing files are create-only. Startup refuses unprotected, symlinked,
hardlinked, oversized or malformed credential material. Save the password directly
from the protected file to Vaultwarden using the authorized owner/deployment
credential workflow: **never print it in logs, agent/model context or chat**.
The owner may then remove the plaintext file; the existing hash remains sufficient.
Do not archive/ship this directory. Installer refresh preserves it and edited TOML.

Only `/login`, its local script, stylesheet and pendant are public. Private HTML
redirects to login; all unauthenticated APIs and private assets fail closed. No
admin status, transcripts, provider details or credentials are returned before
sign-in. `/api/login` accepts only a bounded password object. Wrong password is
401; malformed input 400; rate-limited requests 429 with Retry-After. Limits: five
attempts/IP/minute, thirty globally/minute, at most two active scrypt verifications,
bounded IP buckets and at most 32 sessions. Successful login creates a random
256-bit token; the server stores only its SHA256 and expiry in memory. Cookie is
host-only, HttpOnly, SameSite=Strict, Path=/, fixed Max-Age. Lifetime is configurable
1–43200 seconds, default eight hours. Expiry, sign-out and process restart revoke
access. Both chat/Admin have Sign out; expired UI requests return to login.

**Direct HTTP LAN access is not encryption.** Cookie/password/transcripts can be
observed by a network attacker; do not reuse this password, expose it publicly or
forward this port to the Internet. Secure-cookie is intentionally absent on HTTP.
This is the requested native LAN single-owner mode, not public/hostile-network
security certification, tenant isolation, or a TLS claim.

## Native sessions and lifecycle

Validated server-generated `web-<UUIDv4>` sessions retain independent transcripts,
working context, cumulative usage and browser selection. Shared owner identity,
filesystem/tools and long-term memory remain shared; these are not tenants.
Four concurrent turns maximum, same-session overlap 409, 256 durable sessions.
Metadata: `memory/webui`; transcript/usage: `memory/history`. Input persists before
202 and inference. Fresh Agent, Tools and provider per turn use the native
personality/harness/onboarding/tool settings. Crash uncertainty is labeled and
never automatically replayed. Interruption is cooperative between model/tool
calls; it cannot undo effects or forcibly stop an uncooperative tool/provider.

All routes return 503 until metadata recovery and SessionGate acquisition succeed.
An independent SQLite writer lock prevents duplicate browser writers. Each server
owns its own gate lease; startup/shutdown never deletes another owner's lease,
worker or A2A service lock. Headless mode can coexist with a warm owner lease;
stop only the service being updated, never terminate the owner's open console.
SIGTERM closes HTTP/speculative sockets, drains handlers/turns and releases its own
resources. SIGKILL cannot clean up an abandoned owner lease; use existing recovery,
not arbitrary lease deletion. Service startup success is not socket readiness.

Request bounds: 64 KiB body, fatal UTF-8/JSON object validation, 8 KiB headers,
15-second request/10-second header timeouts, 64 connections, exact static routes,
validated IDs, 80-character titles, 16000-character messages, 8 MB history reads.
No-store/nosniff/no-referrer/self-only CSP. No arbitrary filesystem routes;
user/tool text uses textContent; assistant formatting builds safe DOM nodes, never
raw HTML. Authenticated Admin exposes only
curated runtime counts, bind, provider type and model—not raw config or tokens.

