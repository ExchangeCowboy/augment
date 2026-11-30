# Augment

<img src="images/augmentlogo.png" alt="Augment pendant" width="160">

Augment is a customizable personal AI agent for your own Linux computer or server. It combines terminal and browser conversation, optional tools and mods, searchable local conversation memory, Markdown reference material, and agent-to-agent collaboration.

**Under active development.** The v1 build number identifies a source payload, not a claim of production readiness or universal model compatibility.

## Install on Linux

Run in an interactive terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/ExchangeCowboy/augment/main/install-public.sh | bash
```

The public entry point downloads a syntax-checked native bootstrap from the pinned GitHub release. That bootstrap downloads a SHA256-pinned runtime archive over HTTPS. Interactive questions use `/dev/tty`, not the script pipe. Inspect [the entry point](install-public.sh) or download it before running if you prefer.

The installer asks for consent, installs into `~/.augment`, registers `~/.local/bin/augment`, then opens `augment config`. It does not start a chat automatically. Cancelling configuration leaves the harness installed; retry with `augment config`. Repeating the command updates a recognized native installation while preserving settings and belongings; it refuses unrecognized existing roots. Do not uninstall to update.

Linux x64 is the exercised platform. Prerequisites include Bash, curl, Python 3.11+, util-linux and working Linux user namespaces. Default restricted access needs the distro Bubblewrap package; missing system packages are disclosed before consent and installed through apt with administrator approval where available. Other package managers require manual prerequisite installation. The installer can provision a private Node 24 runtime. Arm64, Windows and native service boot/logout are not verified by the Linux checks. See [installation](INSTALLATION.md) and [access levels](design/ACCESS.md).

After configuration:

```sh
augment chat
augment --version
```

## Models and capabilities

- **Codex / ChatGPT:** device authorization through the installed Codex runtime. Availability depends on your account; Augment does not silently substitute a billable API key.
- **Compatible local or hosted HTTP service:** configure an endpoint and model supporting Augment's structured decision protocol. Merely exposing an OpenAI-compatible endpoint does not prove compatibility. Public endpoints require HTTPS; private-LAN and loopback HTTP are supported.
- **Optional tools and mods:** commands, file editing, web research, remember/Dream, skills, Cortex and A2A/Backchatter. Install packages under `mods/`; mod-owned state belongs under `data/<modname>/`. Core conversation memory remains under `memory/`. Enable/disable changes require restart. All mods can be off for plain chat.

See [provider setup](design/PROVIDER-SETUP.md), [mod authoring](code/mods/AUTHORING.md), [memory](design/MEMORY.md), [Cortex](design/CORTEX.md), [A2A](design/A2A-BACKCHATTER.md), [WebUI](design/WEBUI.md) and [whole-installation backup/restore](design/BACKUP-RESTORE.md).

## Data and permissions

Settings, identity and history are stored locally. Relevant instructions, conversation and tool results are sent to the model service you select: local storage does not imply local inference.

Mods are trusted host-account code, not isolated plugins. Command/file enforcement depends on the configured access level; Level 5 permits direct account-level execution. OS permissions still apply. Review extensions, use an appropriate account, and keep credentials and runtime data out of Git.

## From source

Install Node.js 24+ and npm, then:

```sh
git clone https://github.com/ExchangeCowboy/augment.git
cd augment/code
npm ci
node app/cli.ts config
node app/cli.ts chat
```

Source runs use `testing/data/` by default. No real model account is needed for `npm run demo`. `npm run install:local` generates a separate installation; it is not the public download installer.

Development checks, from `code/`:

```sh
npm test
npm run check
npm run demo
```

See [patch notes](CHANGELOG.md), [the build pipeline](design/PIPELINE.md), [AGENTS.md](AGENTS.md) and [release checks](design/VERIFICATION.md). The public source snapshot preserves the existing GitHub history, while private development/support history and generated results stay out of distribution. Offline fixtures verify plumbing, not live-model quality or account entitlement.

## License and attribution

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for creator attribution. Commercial use, redistribution, paid mods and differently named forks are permitted subject to the license and required notices. Augment was created with AI assistance; this is not a claim that every line was hand-written.

## Community

[Join the Discord](https://discord.gg/B2mkrruSZ8).
