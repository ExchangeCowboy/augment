# Native browser runtime

The WebUI uses the same `Agent`, provider adapters, Tools, startup-enabled Mods,
Skills and native session persistence as terminal chat. It is not a second agent
loop. Terminal launch does not start this listener.

## Durable owner state

- Conversation metadata and text drafts live beneath the selected data root's
  `memory/webui/`. They are shared by signed-in browsers of this instance, not
  browser-local records. Draft saves and metadata changes use separate revisions;
  conflicting tabs receive 409 and retain their unsaved text. A recovered draft
  is never submitted automatically. Native history retention still depends on
  the configured session-persistence mod; disabling Remember is not overridden.
- `/api/sessions?search=…&archived=true|false` searches titles and native visible
  history. Archive hides a conversation without stopping its work. Rename and
  archive use `/api/sessions/:id/metadata` with its current revision.
- `/api/presentation` exposes only name, accent, revision and the exact TUI skins.
  Writes reuse native config parsing, comment-preserving serialization and the
  compare-before-write configuration transaction. Provider/auth/mod settings are
  not reset. Display names remain separate from stable agent IDs.
- `/api/effects` and `/api/widgets` retain their independent revision contracts.
  Missing effects resolve to Clean & Random, 800 ms. Existing explicit effects,
  accents and layouts are preserved. Default layout is Conversations/chat/Activity;
  Agents and Backchatter remain available in the layout editor. Ordinary splitter
  drags/keys save; editor changes retain explicit Save/Cancel.

## Authentication and shutdown

Owner cookies remain HttpOnly and SameSite=Strict with an absolute expiry. Only
SHA-256 bearer digests, expiry and a credential fingerprint are stored in the
owner-only `config/webui-auth/sessions.db`; no raw cookie is written. Unexpired
sessions survive a supported process restart. Logout deletes its digest. The
password route requires the current password, uses native scrypt and the config
write transaction, preserves the changing owner's session and revokes all other
sessions. Handled session-store failures restore the previous credential. An
abrupt crash between credential and session publication fails closed on restart
and may require signing in again. Credential values never enter model context,
Activity or responses. Existing private-LAN/Host/Origin/auth restrictions remain;
this is not a public-Internet authentication design.

`WebUI.close()` retains explicit interruption behavior. `WebUI.drain()` refuses
new mutations, waits for accepted turns to finish and save, then closes. The
native `webui` CLI registers the same cooperative updater receipt as other native
consumers and uses drain on normal shutdown. This does not authorize stopping an
unregistered legacy or foreign-owned service; the updater must still refuse it.

Private vault entry still requires the supported interactive terminal form.
Existing protected credential consumers are unchanged; this work does not add
browser secret injection or permit entering passwords in chat.

## Remaining integration boundaries

This increment is not complete browser/CLI configuration parity: provider/device
setup/model discovery, Mods apply/reload orchestration, configured installer
service topology, conversation deletion, image upload/provider vision input,
image drafts/history and owned generated-file delivery require their native
integration before a full WebUI delivery can be accepted. Do not infer support
from static previews or add simulated controls/replies for those paths.
