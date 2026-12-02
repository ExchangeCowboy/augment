# Private credential input to commands

`vault-ssh-exec`, original `password-vault` action `ssh-exec`, and `run-command` accept optional `private_input`. The model selects current vault metadata and an explicit destination; the runtime decrypts and writes password lines directly to that invocation's stdin. No clipboard, string/placeholder substitution, secret-bearing argv/environment or separate command runner is used.

## Password-required sudo over SSH

Find the selected login first. Copy its reference and **exact stored target**:

```json
{
  "reference": {"id": "copy-from-find", "revision": 1},
  "command": "sudo -S -k -p AUGMENT_SUDO: id -u",
  "private_input": [{
    "reference": {"id": "copy-from-find", "revision": 1},
    "target": "ssh://fixture.invalid:22",
    "channel": "stdin",
    "prompt": {"stream": "stderr", "text": "AUGMENT_SUDO:"}
  }]
}
```

For the original interface, use `action:"ssh-exec"` and top-level `id` instead of top-level `reference`; `private_input` is identical. SSH authentication and stdin are independent: the command still authenticates using the selected SSH login. A different stdin credential is allowed only when its exact target and username match that login. Both credentials' revisions are checked again before execution and during use. Host-key pinning/mismatch protections and run-command/required-skill/access gates remain in force. No sudoers or server-policy change is required or performed by this feature.

A nonzero command exit is a command failure, not successful privilege escalation. Verify the actual requested action with readback. `sudo -S` must be supported by the destination's policy; requiretty policies, `/dev/tty`-only programs and arbitrary interactive shells are not supported by this pipe-only path.

## One invocation, ordered input

`private_input` contains one to four closed objects:

- `reference:{id,revision}`: selected current credential metadata, not a password.
- `target`: exact stored target, also required to equal the consumer destination.
- `channel:"stdin"`: the only supported input channel.
- Optional `prompt:{stream:"stdout"|"stderr",text:"exact literal prompt"}`: wait for that prompt on that stream before submitting this line. Prompt text is bounded to 512 characters and may span chunks. It is not a regex or a general expect script.

Only the first line may omit `prompt` (immediate submission). Later lines require distinct, program-appropriate prompts; matching starts anew after the preceding submission. Each step writes once, never retries, and stdin closes after the last line. For example, after sudo a trusted program can request another credential on stderr with `SECOND:` and receive a second selected reference. This works within the same running exec, not as a later tool call into an old terminal. Repeated prompts do not automatically resend failed passwords.

Every controller owns exactly its new process/SSH exec channel. No global input session, externally selectable PID, persistent session handle or cross-process input lookup exists. Additional session fields, other channels, stale revisions and wrong targets/users reject before the command. `private_input.lines_submitted` and `lines_planned` in results describe runtime stdin submissions, **not proof that the destination consumed/authenticated them**. A missing prompt can leave fewer submitted lines; inspect command exit and output. Timeout/cancellation/revision changes stop further input and can leave already-started effects uncertain. Closing SSH is not remote rollback; inspect state and never replay uncertain mutations automatically.

## Local run-command

Use a credential whose stored target is exactly `process://local`. Lite can add it with `{"type":"local","friendlyname":"Local sudo"}` (no host/port); the original add uses that target. Username/password entry remains owner-private. Copy its reference into `run-command.private_input`, with `target:"process://local"` and `channel:"stdin"`. It feeds only this invocation's policy-controlled shell stdin. It cannot select a stored remote SSH credential for local insertion. The vault interface must be enabled, and existing command tool/skill/access settings still apply. Credentials are not a bypass for the OS, shell policy or local sudo policy.

## Boundary and limits

Values are confined to encrypted vault storage and in-memory runtime/SSH/process input. Full bounded output is redacted for literal, base64, hex and URL-encoded selected-password reflections before results reach model/history/diagnostics. SSH overflow withholds output; private local overflow withholds both streams instead of returning a potentially cut password prefix. Passwords are never placed in the submitted command, arguments, environment, tool input, provider request or clipboard by this mechanism.

Use trusted programs and destinations. Output filtering cannot detect arbitrary partial/obfuscated encodings, malicious endpoint covert channels or a program deliberately persisting its input. Shells and mods running under the account can read its vault key; this is not same-UID adversarial isolation. Password strings cannot be reliably zeroized by JavaScript. There is no durable interactive session manager, generic PTY input, automatic prompt guessing, arbitrary placeholder replacement or automatic mutation replay.

The explicit `development/tests/private-process-input-pty.py` fixture requires root on an authorized test host. It creates only its random fixture account, temporary password-required rule and loopback OpenSSH daemon, then removes them in `finally`. It exercises real private terminal entry and actual provider requests/tool dispatch, real OS password sudo, mutation/readback, subsequent prompts, rejected bindings, cancellation and reflection checks. Its provider is synthetic/offline; this establishes plumbing, not live-model judgment or reliability.
