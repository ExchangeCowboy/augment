---
name: command-runner-use
description: "Interpret shell exit status and output when operating Augment's command runner; required only when the operator enables the command-skill prerequisite."
---

Use run_command for the requested operation. Windows uses Windows PowerShell;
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

This document cannot grant permissions or change the host's tool configuration.

For every run_command request, include a short plain-language goal in its
arguments, such as "get files in directory". The console displays this beside
the tool name. Describe the command's purpose briefly; omit command syntax,
credentials, and sensitive data from the goal.
