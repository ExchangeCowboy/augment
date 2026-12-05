# Augment v1 · WebUI settings and continuity candidate

Linux preview candidate; publication and delivery require acceptance.

- Independently remembers left/right panel visibility per agent across Admin, reload and other browsers; responsive clamps do not overwrite saved choices.
- Resolves the existing configured agent name into a small runtime-owned identity-context instruction, without rewriting custom personality or introducing a second name setting.
- Adds **Require Login Password For WebUI**, enabled by default. Turning it off deliberately permits both conversations and Admin to anyone who can reach the private listener. Host, Origin, private binding and request safeguards remain; the stored credential is retained. Re-enabling keeps the enabling browser signed in while revoking old sessions. Password controls include authenticated-session reset.
- Exposes the native five filesystem permission levels and Level 4 allowed/read-only paths. Uses existing policy enforcement, transactions and locks. Level 5 remains limited to existing OS-account privileges; no automatic sudo.
- Uses accessible right-aligned Mod switches, native settings authority and honest pending Apply state, including per-tool configuration edits. Apply waits for admitted work; other terminal/A2A sessions retain normal relaunch semantics.
- Adds named skin swatches with keyboard selection. Text-effect color follows the skin; removes Orange as a separate effect, renders legacy Orange as Clean symbols, and defaults only missing/unset selections to Mixed Symbols.
- Preserves conversation-specific reading position and bottom-follow through Admin, conversation switching, reload and responsive layout changes, without interpreting temporary resize geometry as user intent.
- Keeps actionable pending/apply/error messages in Mods; routine provider/model details stay in Configuration.
- Modestly reduces the initial composer while retaining multiline expansion. Adds last-turn and conversation input/output token usage beneath it, with expandable cached input. Unknown/partial counters are unavailable, not zero. Cumulative usage is not context occupancy.
- Preserves existing Augment branding, fonts, native tool/provider paths and installer safeguards. No framework or dependency changes.

Scope: deterministic Linux offline native HTTP/runtime/browser checks, not live-model reasoning, owner-provider commissioning, other platforms or service boot/logout qualification. Existing installer/release authenticity limits are unchanged.

## Earlier preview notes

# Augment v1 · Build 38 candidate

Linux preview candidate; publication and delivery require acceptance.

- Native browser conversations now retain server-side drafts, rename/archive/search, readable history and shared widget layout, name and appearance settings. Conflicting saves retain unsaved edits; reconnect never sends a draft automatically. Unsaved offline edits are lost if their page is discarded.
- Sectioned Admin adapts the native provider/model setup, catalog discovery, masked new-key transaction and Codex device flow. Existing connection reuse preserves credentials and skips service setup. Saved keys are not returned to the page. Private vault entry remains terminal-only.
- Apply drains accepted work and reconstructs the effective provider and Mods without replacing the listener, cookie or drafts. Failed reloads refuse new turns while allowing settings repair. Other CLI/A2A consumers keep their settings until normal relaunch.
- Adds validated PNG/JPEG/WebP uploads, owned generated-image/file downloads and confirmed conversation disposal through native memory cleanup. Image input requires Remember and advertised Codex capability or explicit HTTP vision configuration; unsupported input refuses instead of pretending to perceive it.
- Bounded curated Activity persists independently of Remember, omits private vault payloads and scrubs recognized credential patterns. This is not hidden reasoning or a universal secret detector.
- Configured daemon and commissioned serve include WebUI unless explicitly disabled. Idle listeners do not block queued peer work; exact owned service reuse and cooperative updater/drain safeguards remain in force. Browser sessions survive supported restarts, and password changes revoke other sessions.
- Bundles sharp 0.35.6 for native image decoding and pins ws 8.23.0 for GHSA-37g9-w4hg-h9qr. Original bundled fonts retain their OFL license and attribution.

Scope: Linux x64 deterministic native/browser/installer fixtures. Offline transport and pixel checks do not establish live-model vision reasoning, owner sign-in, guest feature acceptance, other platforms or real service boot/logout persistence. Existing installer/release authenticity limits are unchanged.

Apache License 2.0; see NOTICE for attribution.
