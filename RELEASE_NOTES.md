# Augment v1 · Build 36 candidate

Linux preview candidate; not published or installed by this change.

- Adds private selected-vault credential stdin to existing SSH and run-command consumers. Password-required sudo can use `sudo -S` with an exact stderr prompt; later credential prompts can receive ordered input within the same exec.
- Supports both original Password vault and Password vault Lite. Lite can also privately add a local-process credential for run-command.
- Binds input to current credential revisions, exact target and the new invocation's stdin; SSH input additionally checks the login username. Wrong destination, stale revision, unsupported channel/session fields and disabled vault interfaces reject rather than substitute strings or expose passwords.
- Stops further input on cancellation or credential changes. Already-started command effects may remain uncertain; no automatic replay. Reports submitted/planned lines without claiming consumption or authentication.
- Redacts selected passwords and common encodings from bounded output. Private local overflow withholds both streams instead of returning a cut secret prefix. SSH host-key pins and existing command/skill/access safeguards remain unchanged.

Checked scope: isolated Linux fixtures with actual OpenSSH, private controlling-terminal entry, synthetic offline provider dispatch and real password-required OS sudo. This is not live-model reliability or owner-client acceptance. Pipe-only input does not support PTY-only programs, arbitrary old-session input or requiretty policies. Use trusted destinations: arbitrary malicious encodings, deliberate destination persistence and same-account vault access are outside this boundary. Release authenticity and installer behavior are unchanged.

Apache License 2.0; see NOTICE for attribution.
