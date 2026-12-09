# Vault

One mod ID, `vault`, with friendly name **Vault**, retains the current combined five-action interface: `add`, `find`, `delete`, `ssh-exec` and `ssh-reset`. The former regular/full HTTP, update, list/get/query and peer-transfer model interface is retired, not merged into a superset. Stored record types, encrypted credentials/sessions, keys, revisions, tombstones and SSH pins are retained in `data/password-vault/`; renaming a feature does not erase its data.

## Entry and use

`vault` requires an explicit action. Add accepts `type: ssh`, a friendly name, bare host and explicit port, or `type: local` with no host/port. Username/password enter only through the private controlling-terminal form, never chat or tool arguments. Browser private entry is unavailable. Cancellation/EOF saves nothing. Find returns metadata, including retained old record types, and exact `{id,revision}` references. Copy the whole reference for delete, SSH and reset; never guess or silently refresh a stale revision. Undeclared actions/fields and invalid active arguments fail before effects. Declared inactive fields do not change the selected action.

SSH uses the saved password in-process, not local SSH argv, environment or clipboard. Execution requires enabled Run Command and the existing filesystem/local-target checks. Disabled execution must not be repaired by adding credentials, resetting pins or silently enabling capabilities. New host keys follow accept-new semantics. Changed pins stop before password authentication or command execution. Reset requires the exact reported old/new fingerprints, current reference and direct private owner confirmation; it removes only the selected login and exact endpoint pin. Output limits, redaction, cancellation and in-flight revision checks remain. A timeout/disconnection can leave remote effects: inspect, never automatically replay.

Optional private stdin binds current references to exact target, username, channel and prompts. Ordinary SSH authentication does not require `private_input`. Run Command private stdin stays foreground-only; managed jobs never retain credential input. The `vault-use` guide is optional and grants no authority.

## Migration and defaults

Fresh installs enable Vault. Existing explicit choices are preserved with deterministic precedence:

1. Explicit new `vault` choice wins.
2. Exactly one old mod enabled migrates enabled.
3. Both old mods true migrate disabled, matching the old conflict's lack of an effective interface.
4. Old explicit false without an enabled peer migrates disabled.
5. With no saved old/new choice, the new default is enabled.

Legacy per-operation/tool denials and current `config/vault.toml` remain effective. Old config files are retained, not reset. Regular-only global denials remain denials after migration. Edited old shipped code/guides are retained inertly as adjacent `.pre-retirement` documents; custom neighboring files and owner skill libraries remain. Conflicting preservation destinations refuse migration. Retired package folders containing only preserved content are not advertised as mods. Both updater lanes use the same exact stock-path retirement manifest and helper; repeated initialization does not register duplicate tools or recreate retired interfaces.

## Storage and limits

The existing owner-only encrypted store and key remain in place. The same AES-GCM, SQLite synchronization, revision/tombstone and host-pin safeguards apply. This is not a Vaultwarden client, OS/service/provider-login migration, external-account revocation or a guarantee against a compromised host. Access Level 5 deliberately grants the account's full filesystem access; trusted same-account code can defeat in-process protections. Packages never include keys, credentials or owner state.

Focused source checks: `node --test development/tests/vault-migration.test.ts development/tests/vault-combined.test.ts`. The preservation fixture also takes `AUGMENT_OLD_VAULT_PRODUCT` pointing to an isolated old stock checkout, never an owner's installation.
