---
name: vault-use
description: Optional guide for the combined action-based encrypted vault.
---
# Combined vault

Use `vault` with an explicit action. Only selected-action fields matter; other declared inactive fields are ignored, unknown fields/actions fail. The saved mod choice limits the action schema: Lite retains private SSH/local add, metadata find, exact-reference delete/ssh-exec/ssh-reset; Full retains its existing HTTP/update/approved-peer operations too. Switching interfaces or enabling capabilities remains the owner's explicit choice.

Lite add: action=add, type=ssh, friendlyname, bare host and explicit port; type=local has no host/port and stores process://local. Username/password are accepted only in the private terminal form. Find returns metadata and exact {id,revision} references; copy the entire reference for delete/SSH/reset. Never guess, silently refresh revisions or put secret values in chat. Full uses existing title/target and id/revision fields shown by its schema.

SSH still requires run-command and existing access settings. New host pins are accepted; changed pins stop before authentication. Explain the exact mismatch and ask the owner before ssh-reset, which requires both copied fingerprints and private local confirmation. Reset deletes only that selected login and endpoint pin. Private stdin accepts current exact references bound to the selected target, username, stdin channel and explicit prompts; no PTY, old-session injection or resend. HTTP remains same-origin and remote operations require existing approved directional peer scope. Inspect actual readback and uncertain outcomes; never replay hidden effects.

Legacy per-operation disable choices remain enforced. This guide is optional; loading it grants no permission and is not required before an operation.
