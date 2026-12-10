---
name: vault-use
description: Optional guide for the combined action-based encrypted vault.
---
# Combined vault

Use `vault` with one of five actions: add, find, delete, ssh-exec or ssh-reset. Only selected-action fields matter; other declared inactive fields are ignored, unknown fields/actions fail. This is the current combined interface, now named Vault. The former regular/full HTTP, update and peer-transfer interface is retired; its encrypted records remain stored, not deleted or converted.

Add: action=add, type=ssh, friendlyname, bare host and explicit port; type=local has no host/port and stores process://local. Username/password are accepted only in the private form in the calling terminal or native WebUI. Find returns metadata and exact {id,revision} references, including retained record types. Copy the entire reference for delete/SSH/reset. Never guess, silently refresh revisions or put secret values in chat.

SSH execution requires the owner's enabled run-command mod/tool and existing access settings; a saved SSH login alone does not grant execution. If disabled, explain that prerequisite before proposing a private credential entry solely to test execution. Do not enable it silently, re-add a login, add a separate local login, or reset a host pin to repair a disabled capability. Ordinary SSH password authentication uses the selected saved SSH login automatically: omit private_input. Optional private_input supplies a secret to the remote command's stdin (for example an explicitly requested interactive program), not SSH authentication; exact prompt strings matter only when this optional field is used. New host pins are accepted; changed pins stop before authentication. Explain the exact mismatch and ask the owner before ssh-reset, which requires both copied fingerprints and private local confirmation. Reset deletes only that selected login and endpoint pin. Private stdin accepts current exact references bound to the selected target, username, stdin channel and explicit prompts; no PTY, old-session injection or resend. Inspect actual readback and uncertain outcomes; never replay hidden effects.

Legacy per-operation disable choices remain enforced. This guide is optional; loading it grants no permission and is not required before an operation.
