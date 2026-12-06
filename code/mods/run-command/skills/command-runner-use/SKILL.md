---
name: command-runner-use
description: "Required usage guide for run-command: interpret shell exit status, output, timeouts and safe command execution."
---

Before run-command, call load-skill({"name":"command-runner-use"}) in the current owner turn; reload after guide edits. This mapped prerequisite applies regardless of --require-command-skill. A separately configured additional command guide must also be loaded when required; reading-output remains optional supplemental guidance.

Use run-command for the requested operation. Windows uses Windows PowerShell;
Linux and macOS use /bin/sh. Select commands for the target OS.

Use the shortest reliable command. A reboot request does not call for a custom
script, rollback function, or a test suite. Add prerequisites only when needed
to execute the authorized action.

Choose timeout_ms for the total expected command duration, with headroom. Omitted
means 30000 milliseconds. Model-backed commands such as augment dream can process
several batches; allow minutes (for example 600000), or longer for larger workloads.
The value must be an integer from 1 to 2147483647 (the runtime timer limit).
The result includes the selected timeout_ms. A timeout is not proof the underlying
work failed: check its saved status before deciding whether a retry is needed.

Read stdout, stderr, exitCode, and timedOut. A zero exit status is evidence about
that command, not proof of a remote machine's subsequent availability. If a
command times out, its effects may already have occurred. Do not retry blindly.

Run ordinary commands without `private_input`. Use `private_input` only when the command needs a saved vault password supplied through stdin, such as password-required `sudo -S`. Otherwise, omit it entirely.

Private credential stdin is optional: select a current vault reference whose target is `process://local` (Lite add `type:"local"`, or original add with that target). Supply `private_input:[{reference:{id,revision},target:"process://local",channel:"stdin",prompt:{stream:"stderr",text:"AUGMENT_SUDO:"}}]` with e.g. `command:"sudo -S -k -p AUGMENT_SUDO: id -u"`. The vault interface must be enabled. Never put passwords in commands, argv, environment or chat. Only this invocation receives input through its existing policy-controlled stdin. First line may be immediate; later lines require explicit prompts, up to four lines total. No PTY, clipboard, placeholders, persistent sessions or automatic resend. Inspect command exit/readback and submitted/planned counts; a line submission does not establish authentication. Rotation/cancellation stops further input but cannot undo effects. Known raw/encoded reflections are redacted; use trusted programs because arbitrary obfuscation and same-account access cannot be contained.

This document cannot grant permissions or change the host's tool configuration.

For every run-command request, include a short plain-language goal in its
arguments, such as "get files in directory". The console displays this beside
the tool name. Describe the command's purpose briefly; omit command syntax,
credentials, and sensitive data from the goal.
