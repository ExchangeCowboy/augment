# Memory Map

Optional native dock widget `memory-map`; add/remove and save through Edit Layout.
`/mem-map/` is the same renderer, alone, on the existing WebUI listener (default
9007). The page, renderer and `/api/memory-map` retain ordinary WebUI authentication.
No separate service, model call, CDN or renderer dependency is introduced.

The read-only content-free feed includes every local-owner canonical source/fact,
working note/reconciliation/workspace and conversation, all current Cortex Markdown
documents, and one point per line of core/unfinished/soul/augment Markdown. IDs are
opaque stable hashes. It does not transmit memory prose, filenames or session names.
Absent databases are not created. Symlink inventory paths are refused/ignored.

The canvas overlays independent type layers; no cross-layer edges. Session and
database edges stay inside actual date groups, and undated records do not fabricate
a shared date. Positions derive only from stable IDs, not collection size. Camera
rotation, breathing and search ripples are decorative. Session-search input emits
a local event and content-free same-origin BroadcastChannel pulse. Skin accent is
read from the existing presentation API; no other luminous hue is used. Core,
soul and augment are brightest; archived evidence/session layers are dimmest.

WebGL uses shared typed buffers, three batched draw calls and no per-point DOM.
Every inventory point remains present. Artistic edge degree varies by layer, and
line exposure adjusts with density; there is no small-layer/old-memory point cap.
Canvas2D is available when WebGL is absent. Hidden/offscreen/removed widgets stop
animation; reduced motion keeps the rich static network. Inventory/accent polling
is paused while hidden. Rendering targets at most 20 frames/sec rather than
running an unbounded foreground loop.

Dense source fixture acceptance includes 23k points. This development host's
isolated Chromium still rendered that fullscreen inventory slowly; smooth dense
performance remains an explicit acceptance gate, not a claim established by the
geometry batching unit test. No hardware acceleration claim is made from WebGL
availability alone. Exact 2D-fallback browser qualification is also still pending.

Focused source check: `node --test development/tests/memory-map.test.ts`.
