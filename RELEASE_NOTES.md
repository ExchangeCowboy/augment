# Augment v1 · Build 41 candidate

Linux preview candidate; publication and delivery require acceptance.

- Restores the Augment header and original pendant, replacing the Cinderframe header artwork.
- Working pendant breathing follows the selected skin again, with a static glow under reduced motion.
- Preserves conversation controls, the agent dropdown and other Build39/Build40 behavior. No CLI, package, path, settings or provider changes.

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
