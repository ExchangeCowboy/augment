# password-vault

Optional per-agent credential wallet. New installations and existing installations with no saved choice leave this mod **off**. It is not a personal password manager or a Vaultwarden client. Nothing enables or configures actual peers automatically.

## Safe failure diagnostics

The selected Lite or Full mod advertises one action-based `vault` interface over the same encrypted store. Lite keeps add/find/delete/SSH/reset only; Full retains HTTP, update and approved-peer actions as well. Existing mod selection, legacy per-operation settings and the new create-only `config/vault.toml` switch remain enforced. The `vault-use` guide is optional and grants no authority.

Both selected scopes return stable reason codes with a safe next action:
`INVALID_ARGUMENTS` names the malformed field without echoing its value;
`PRIVATE_ENTRY_UNAVAILABLE` means the local session cannot open/setup a usable
controlling-terminal private form; `CANCELLED` means private entry was cancelled
before saving. `REMOTE_MANAGEMENT_NOT_AUTHORIZED` comes only from the authenticated
receiving policy, is carried in the bound encrypted response, and is not inferred
from HTTP authentication/network errors or an empty local managers list. An empty
managers list does not disable local private entry.

Existing SSH/HTTP status, revision, host-pin and private-process-input diagnostics
remain available. Arbitrary exceptions are not copied into model-visible errors.
`not_applied` is used only at known pre-effect boundaries; an uncertain save/remote
operation remains `unknown`, requiring inspection rather than automatic replay.
A management denial during confirmation after a successful remote write retains
its typed reason but reports the aggregate outcome as `unknown`: denial of the
readback does not prove the preceding change was not applied.
No browser credential-entry feature or permission changes are added.

## Owner setup

Enable `password-vault` in `augment mods`, save, and reopen Augment. Tool settings seed only when the enabled package is registered. `config/password-vault.toml` contains:

```toml
enabled = true
managers = []
```

To let an already authenticated A2A peer manage this agent, put that peer's **exact configured agent ID** in this receiving agent's `managers` array, then restart. Example placeholder only: `managers = ["Teacher"]`. This direction lets Teacher list/query metadata, replace an explicitly identified entry, and remove this agent's local entries; it gives this agent no management authority over Teacher. IDs must refer to actual configured A2A peers. No titles, model claims, ordinary messages or connection alone confer management authority. Use the existing supported A2A configuration and distinct directed credentials; do not place tokens in the vault's TOML file. No fleet relationships are shipped.

A2A and password-vault must both be enabled at both endpoints, with an existing authenticated HTTPS route or literal loopback SSH tunnel. The A2A listener advertises `urn:augment:password-vault:1` only while the vault tool is enabled. Clients negotiate this capability before sending a credential; incompatible peers fail without a prose fallback.

## Agent actions

`vault` in Full mode has these actions (plus Lite-compatible metadata `find`):

- `list`, `query` (`query` string), `get` (`id`): metadata only — ID, title, exact target, username, password presence, revision and copy provenance.
- `add` (`title`, `target`): asks the owner in a separate private terminal form for username and password. Password characters are masked; neither field is admitted as a chat message. Escape, Ctrl-C, EOF or shutdown cancels without saving. No terminal means a visible failure, not a chat-password fallback.
- `update` (`id`, current `revision`, optional `title`/`target`): same private form; atomically replaces the entry only if its revision still matches. The whole username/password pair is entered again. The ID remains stable.
- `delete` (`id`, current `revision`): deletes only this local stored copy. It does not revoke external accounts, established sessions or another agent's copy.
- `http-basic` (`id`, optional `method` and `body`): inserts Basic authentication at runtime into a request to the exact saved URL. Methods: GET (default), HEAD, POST, PUT, PATCH, DELETE. A supplied body is ordinary model data, not a secret-substitution language.
- `http-form` (`id`): stateless username/password POST; no generic cookie jar.
- `http-login` (`id`): Proxmox ticket login. Save the **complete** URL `https://HOST:8006/api2/json/access/ticket` and enter the realm-qualified username (e.g. `root@pam`) privately. Bare saved IPs do not imply protocol/port/path. Ticket and CSRF are retained encrypted by this runtime, never returned or taught.
- `http-request` (`id`, `path`, optional `method`, `body`, `fields`): continues that session on the same origin under `/api2/json/`. Mutations send the runtime-owned CSRF header. Body is ordinary URL-encoded data. Example: GET `/api2/json/nodes` with `fields: ["/data/0/node", "/data/0/status"]`; POST a permitted API action, then GET its observable state to verify it. `fields` are explicit JSON pointers to non-secret scalars only; no raw object/body/header export. With no fields only status returns. Responses are bounded to 256 KiB; at most 20 scalars of 4096 characters each. No arbitrary custom headers.
- `http-logout` (`id`): removes this runtime's local session, not server-side revocation. Sessions survive process restart, expire locally after 90 minutes, and are removed on credential replacement/deletion/reteaching or 401/403. Login explicitly again after failure/expiry; mutations are never automatically replayed.
- `teach` (`peer`, local `id`, optional `remote_id` for a manager): copies the entry runtime-to-runtime. Default recipient ID is stable for the authenticated teacher and source entry. Later local password updates followed by teach replace that recipient entry, not a duplicate. No automatic synchronization. A nonmanager may teach its own stable copies; an owner-designated manager may explicitly replace another recipient entry.
- `remote-list` (`peer`), `remote-get` (`peer`, `remote_id`), `remote-delete` (`peer`, `remote_id`, current recipient `revision`): owner-configured management only. Successful writes include an exact recipient metadata/presence readback. Offline or failed requests never report deletion or verified teaching.

The HTTP consumers allow HTTPS with normal certificate verification, or ordinary HTTP on loopback and private LAN addresses (RFC1918 IPv4 and unique-local IPv6). Private hostnames work when every resolved address is private; the request connects to a validated pinned address, not a second DNS lookup. Public, unspecified, link-local and IPv4-mapped IPv6 HTTP addresses are rejected. No extra approval toggle or per-entry grant is required. HTTP is unencrypted: use only trusted LAN services. Self-signed Proxmox certificates require a trusted chain; no TLS bypass. Redirects are never followed. Basic/form return status only. Fixed safe diagnostic codes explain invalid URLs/protocols/requests, HTTP endpoint policy, DNS/reachability/timeouts, TLS trust/negotiation, authentication rejection (401/403), blocked redirects and unsuccessful HTTP statuses. Native exceptions, response content and URL/query values are never added to diagnostics. A timeout or transport failure does not prove a write was not applied; do not blindly replay it. Session requests additionally return explicitly selected non-auth scalar fields, rejecting auth-named pointers and literal/base64/URL-encoded reflections of known password/ticket/CSRF. **This is not a secrecy guarantee against a malicious service:** arbitrary encodings, covert channels and disguised secret fields cannot be detected reliably. Only use trusted endpoints and select ordinary operational data; selected data reaches the model/history. Login status alone is not account/operation verification; perform a follow-up request and observable readback. Passwords/tokens never enter argv, local shell, environment or clipboard. Browser paste and WebUI private entry are **not implemented**. SSH password authentication is implemented below; no terminal password injection is used.

## SSH commands

Save target **`ssh://HOST[:PORT]`**, e.g. `ssh://192.0.2.36` or `ssh://[2001:db8::10]:2222`. Default port is 22. No embedded username/password, query, fragment or remote path is accepted (an optional trailing slash is allowed). Enter the OS account separately in the private form, e.g. **`operator`**, not Proxmox's `root@pam` web realm.

- `ssh-exec` (`id`, `command`, optional `timeout_ms`): actual remote shell command under that account, using the current stored password through maintained `ssh2`. Password-only authentication; no local SSH executable, agent/key fallback, askpass script, environment or clipboard. Each call opens a fresh connection. Ordinary remote mutations are allowed; useful bounded `stdout`, `stderr`, `exitCode`, signal and status return to the model. A nonzero remote exit returns `ok:false` with those details.
- First use follows accept-new semantics: `ssh-exec` automatically pins a new host SHA256 fingerprint before password authentication and command execution, without an owner prompt. `ssh-trust` explicitly probes and pins a new host without authenticating; agents can call it without an interactive terminal. This trusts the first observed key, not an independently verified host identity. Trust pins are local per hostname+port in the private vault database; teaching does not teach trust. Existing pins survive credential rotations/deletions and every new addition. `host_mismatch` returns the entry ID/revision, hostname/port and old/new public fingerprints before any password authentication or remote command. Explain the change and ask the owner; never retry past it. `ssh-reset` takes that exact `id`, `revision`, `old_fingerprint`, `new_fingerprint` and opens a local owner confirmation (no approval argument or peer-prose approval). Rejection/cancel leaves state intact. Approval reprobes the presented key and atomically deletes only that credential and the exact old hostname+port pin, with revision/pin checks; a changed observation refuses the reset. Add the new login through private `add`, then use SSH normally. Other entries remain, including those sharing the endpoint; clearing the shared pin means their next use accepts the then-presented key too, and the owner confirmation states this scope. OS known_hosts is untouched.
- All SSH actions require the ordinary `run-command` mod/tool enabled and the existing access settings; usage guides are optional. If execution is disabled, `SSH_CAPABILITY_DISABLED` reports `not_applied` before network or private form activity; never enable it automatically or re-add credentials to work around the owner choice. Local working-directory access still applies. At Levels 1–4, loopback, unspecified and resolved local-interface targets are rejected so this helper does not directly bypass the local filesystem sandbox. Remote shells are not filesystem-sandboxed by Augment: only supply credentials for trusted remote accounts. Forwarding/proxy endpoints can defeat locality checks; these are not adversarial network isolation. Level5 deliberately has no such host/path/identity bans and uses the existing account's authority.
- Remote command is at most 16,000 characters; default deadline 30 seconds, maximum 120 seconds, output budget 64 KiB **combined raw stdout/stderr**. Oversize output is withheld and connection closed rather than returning a truncated secret fragment. Whole completed buffers are redacted for the current password's literal/base64/URL/hex forms and terminal controls removed. Output still is ordinary model/history data; arbitrary encodings/covert channels from a malicious remote endpoint cannot be prevented. Use trusted hosts.
- Timeout, shutdown signals (SIGINT/SIGTERM), cancellation and in-flight credential changes close the local channel/connection and report uncertain outcome. Closing SSH cannot guarantee termination/rollback of detached remote work. Inspect observable remote state; never automatically replay a mutation. Password changes/reteaching/deletion stop a running local consumer on its next revision check and every later call rereads the current credential. No SSH sessions or passwords are cached between commands.

## Storage, transport and conflicts

`<data-root>/data/password-vault/key` and `vault.db` are owner-only (0600) in owner-only directories (0700), with symlink/ownership/mode checks. Node's maintained crypto supplies random keys/nonces, AES-256-GCM authenticated encryption and HKDF-SHA256. Credentials and pending outgoing transfer bodies are encrypted; operation receipts contain metadata only. SQLite transactions, full synchronization, revision checks and tombstones prevent concurrent overwrite and stale replay resurrection. Updating/deleting an entry also purges its retained outgoing secret payloads; SQLite secure_delete is on. This is not a forensic erasure or backup-deletion guarantee.

The binary secret side channel is JSON containing authenticated ciphertext, not an A2A task/message. It reuses the existing directed bearer authentication and derives a domain-separated encryption key from that direction's credential. Sender/recipient and response direction are authenticated associated data. Each call has a fresh response challenge. Mutations bind a stable operation ID to a locally keyed HMAC-SHA256 request fingerprint in the same SQLite transaction as the effect; different payloads under that ID fail. The keyed fingerprint avoids retaining an unkeyed offline password verifier. The sender retains the original expected revision encrypted before the request. A lost receipt can be retried idempotently, then read back; it cannot silently turn into an unconditional overwrite. Receiver errors are generic. No credential payload enters ordinary A2A tasks/history, full-message synchronization or Backchatter.

A conflict is a failure, not permission to overwrite newer data. Inspect current local/remote metadata; a new explicit source revision can be taught after resolving a conflict. Deleting a recipient copy does not silently restore it on an old successful teaching retry. Teaching a newly updated source can intentionally create it again using its existing stable ID and tombstone revision.

Both local refresh and native updates preserve the private directory and owner settings. Packages never ship a key or credential database. Disabling the mod leaves stored entries inert and preserved; reenabling/restarting restores availability.

## Honest boundary

This protects ordinary model-facing results, prompts, history, diagnostics, filesystem tools and restricted commands. At access levels 1–4, private runtime paths and aliases fail checked access; Bubblewrap hides the private directory from commands even under a wider root grant. **Level5 intentionally has full account access.** It can read the key, modify trusted runtime code or otherwise defeat this protection; so can unrestricted trusted mods or another process running as the owner. There is no separate secret service/OS principal, memory-locking or guarantee against a compromised host, terminal recorder, malicious code, same-account debugger, crash dump or endpoint covert channel. Secrets necessarily reach their configured target and authorized recipient runtimes. This mod does not add per-entry ACLs, use/share permissions, confirmation policies or conditional grants. Possession grants both use and teaching.

## Local verification

With Node >=24, from source `code/`:

```sh
node --test development/tests/password-vault.test.ts
python3 development/tests/password-vault-pty.py /absolute/node /absolute/product /absolute/results
AUGMENT_VAULT_PTY_INTERRUPT=1 python3 development/tests/password-vault-pty.py /absolute/node /absolute/product /absolute/other-results
```

For extracted-package checks, `AUGMENT_VAULT_PRODUCT=/absolute/extracted/augment` selects the exact product for the Node tests; the Python harness already takes it as an argument. Fixtures use isolated roots and synthetic credentials only, two separate A2A listener processes, a real local fake HTTP login service and the actual CLI/Agent with an offline scripted HTTP model. These are runtime plumbing and privacy checks, not live-model usefulness or guest acceptance.
