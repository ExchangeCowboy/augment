# Vault (formerly Password vault Lite)

The current five-action combined interface is now the single `vault` / **Vault** mod. The former regular/full interface is intentionally retired; it is not a second selectable adapter or a feature superset. Old encrypted record types, keys, revisions, tombstones and SSH pins remain stored unchanged.

The canonical current contract, migration precedence and safeguards are in [Vault README](../code/mods/vault/README.md) and its optional [usage guide](../code/mods/vault/skills/vault-use/SKILL.md).

- `vault` action `add`: private terminal entry for SSH or local process credentials.
- `find`: metadata and exact `{id,revision}` references, including retained record types.
- `delete`: exact-reference local deletion and verified tombstone.
- `ssh-exec`: exact-reference password-only SSH through the existing Run Command/access and host-pin safeguards.
- `ssh-reset`: copied mismatch fingerprints, current reference, direct private owner confirmation and exact credential/pin deletion.

The former split `vault-*` tools and regular/full HTTP/update/peer-transfer operations are not advertised. No model-based interface switching, automatic permission change or credential deletion accompanies this rename. Existing explicit choices migrate deterministically; both-old-enabled conflicts remain disabled unless the new explicit `vault` choice says otherwise.

Private stdin is described in [PRIVATE-PROCESS-INPUT.md](PRIVATE-PROCESS-INPUT.md). Synthetic offline provider and native PTY/SSH tests establish runtime plumbing and boundaries, not live-model judgment or usefulness.
