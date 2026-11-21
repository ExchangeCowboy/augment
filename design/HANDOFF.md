# Current development handoff

## Working rules
Use [AGENTS.md](../AGENTS.md) and [SELF-DEVELOPMENT.md](SELF-DEVELOPMENT.md). Build checks are local and focused. The owner tests disposable development installations after code is copied and Augment restarted. Full checks belong to an owner-requested numbered GitHub release. A push is not a release.

## Current product
Source is in `code/`; generated installs and runtime data are not source. Native CLI/WebUI, mods, Cortex, teaching and A2A/Backchatter are implemented. The Linux terminal installer supports URL-first local/LAN setup with model discovery and private-LAN HTTP. Windows paths exist but platform verification differs.

## Current work
The development workflow uses Git-based source recovery. `augment restart` is implemented for Linux systemd user services, including the WebUI, A2A service and Augment-owned connection forwards. It restarts running supported units, not stopped fixtures or external inference servers. Interactive terminal/voice processes must be reopened separately. Focused local CLI tests exercise service selection and failures without restarting host services. Use [VERIFICATION.md](VERIFICATION.md) for a numbered release, not as a checklist for every edit.

Previous machine-specific deployment logs remain outside the published source. They are historical evidence, not instructions or pending gates.
