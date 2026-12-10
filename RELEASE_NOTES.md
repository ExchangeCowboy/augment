# Technical preview notes (release title pending)

- Vault opens its private username/password form inside the native WebUI when called from a browser conversation. The existing private TUI/terminal form remains available for terminal conversations; the calling interface chooses the channel automatically.
- Browser private input goes directly to the encrypted vault through an authenticated, same-origin, conversation-bound channel, never through chat, model input or tool activity. Passwords are masked, and fields are cleared on submission or closure.
- Cancel/Escape saves nothing. Owner Stop and shutdown cancel pending private entry. Stale or wrong-conversation submissions are rejected; no private answer is automatically replayed. SSH host-reset confirmation uses the same calling-interface channel with the existing exact reference and host-pin safeguards.

Qualified with synthetic offline native runtime and browser fixtures. Owner live-model and guest acceptance remain separate. This technical note does not assign an owner-approved human-readable release title.

Apache License 2.0; see NOTICE for attribution.
