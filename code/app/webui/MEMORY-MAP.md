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
rotation, breathing, work brightening and search ripples are decorative, not evidence
of any particular memory being used. While foreground owner turns are admitted by
this WebUI server, randomly selected nodes brighten independently with varied
timing, speeds and durations. The authenticated content-free
`/api/memory-map/activity` reads that existing admission state every 500 ms while
visible, without waking a model. Both the dock widget and standalone page stop
work brightening at the next state read after completion, failure or interruption;
background skill reviews do not prolong it. Redirect continuations retain one
admission, without a false idle gap. Reduced motion uses a static work glow.
Session-search input emits
a local event and content-free same-origin BroadcastChannel pulse. Skin accent is
read from the existing presentation API; no other luminous hue is used. Core,
soul and augment are brightest; archived evidence/session layers are dimmest.

WebGL uses shared typed buffers, three batched draw calls and no per-point DOM.
Every inventory point remains present. Artistic edge degree varies by layer, and
line exposure adjusts with density; there is no small-layer/old-memory point cap.
Canvas2D is available when WebGL is absent. Hidden/offscreen/removed widgets stop
animation; reduced motion keeps the rich static network. Inventory/accent polling
is paused while hidden. Rendering follows the browser's animation cadence up to
approximately 60 frames/sec, with adaptive backing resolution on slower renderers.

Every non-hidden, nonsymlink Markdown file under the actual memory root is line-inventoried, including nested owner notes. Core/unfinished keep their own layers; other memory Markdown and identity/user.md form the foreground layer. Identity soul/augment retain their distinct layers. No paths outside those intended roots are crawled.

Dense source acceptance includes 23k points. Actual Chromium diagnostics identify
ANGLE SwiftShader software rendering, not a physical GPU. Native submission costs
were small while active compositor/frame cadence slowed with canvas pixel area.
The renderer now adapts backing resolution between full and half scale from real
frame intervals, preserves all points and edges, compensates line/point energy,
and restores quality cautiously after sustained fast frames. Camera speed uses
elapsed time rather than pretending a slow frame lasted 100 ms. The half-scale
floor preserves visual detail; it does not manufacture smooth-GPU acceptance.
The software host still needs physical-GPU qualification through the coordinator's
existing browser, not a VM/GPU provisioning change. Canvas2D-unavailable-WebGL was
exercised against the same real inventory; the fallback also renders a decorative
accent-only search ring. Search glow is visible and decays in native shader pixel
comparisons with only camera/time uniforms held fixed for that diagnostic.

Focused source check: `node --test development/tests/memory-map.test.ts`.
