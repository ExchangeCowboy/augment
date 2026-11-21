# Augment

<img src="images/augmentlogo.png" alt="Augment pendant" width="160">

Augment is a customizable personal AI agent that runs on your own computer or server. It brings together conversation, tools, persistent memory, a maintained reference library, and agent-to-agent collaboration.

It is built to be inspectable and adaptable: readable configuration, editable instructions, on-demand skills, and self-contained mods. Connect it to Codex through your ChatGPT login or to a compatible local or hosted model service.

**Status: alpha.** Augment is under active development. Expect rough edges and changing interfaces. It is intended for people comfortable configuring AI tools and managing the systems those tools can access.

## What it does

- **Terminal and browser conversation.** The native web interface has a docked, resizable workspace, agent badges, a separate administration page, and configurable text effects.
- **Tools that do work.** Run host commands, edit files, search the web, read pages, and work with local knowledge. Tools can be disabled individually.
- **Persistent memory and reference material.** Local SQLite-backed history and experience memory sit alongside a Markdown Cortex for maintained knowledge. These serve different purposes; neither requires Obsidian.
- **Editable behavior and on-demand skills.** Keep instructions and procedures in readable files rather than burying them in provider code.
- **Self-contained mods.** Package tools, skills, and simple widgets together under `Mods/`. Enable or disable a package, then restart Augment to apply the change.
- **Agent-to-agent collaboration.** Connect configured peers through A2A, with a read-only Backchatter view of participating agents' recorded communication.

Capabilities depend on the selected model, configuration, and enabled tools. An OpenAI-compatible endpoint alone does not guarantee that its model can follow Augment's decision protocol.

## Model connections

**Codex:** use an existing ChatGPT-authenticated Codex installation. Augment does not silently fall back to a billable API key.

**OpenAI-compatible service:** use a local or hosted endpoint supporting the structured responses Augment needs. Plain HTTP works for loopback and private-LAN endpoints; public endpoints require HTTPS. Hosted providers may charge for usage.

See [provider setup](design/PROVIDER-SETUP.md) for API requirements, configuration, and limitations.

## Getting started from source

You need **Node.js 24 or newer**, npm, and a supported model connection. Linux headless CLI operation has been verified. The project also includes Windows launchers and a desktop/voice path; verification differs between interfaces.

This repository contains the development workspace, not a prebuilt installation. From the repository root:

```sh
cd code
npm ci
node app/cli.ts setup
node app/cli.ts chat
```

Setup selects the provider, model, and enabled tools without making a model request. First-run onboarding establishes the agent's identity and user information. Source runs keep runtime data under `testing/data/` by default.

To try the offline demo without a model connection, run `npm run demo` from `code/`.

To generate a separate local installation, run `npm run install:local` from `code/`. Read the [workspace layout](design/LAYOUT.md) and [technical reference](design/REFERENCE.md) before moving existing data.

The [installation guide](INSTALLATION.md) covers the Linux terminal installer. Source-checkout commands and extracted-package commands use different paths.

## Your data and access

Augment stores settings, identity, history, memories, and workspace files locally. **Local storage does not mean local inference:** relevant instructions, conversation content, and tool results go to whichever model service you configure.

Tools and enabled mods run with the host account's permissions. Augment has configuration checks and application-level controls, but it is **not a sandbox**. Use an account with appropriate access, review third-party mods before enabling them, and test consequential workflows before relying on them. Keep credentials and personal runtime data out of source control.

## Customization and documentation

- [Configuration and technical reference](design/REFERENCE.md)
- [Provider connections](design/PROVIDER-SETUP.md)
- [Web interface](design/WEBUI.md)
- [Mod authoring](code/Mods/AUTHORING.md)
- [Cortex reference library](design/CORTEX.md)
- [A2A and Backchatter](design/A2A-BACKCHATTER.md)

Mod enable/disable changes require a restart. Mods are trusted extensions, not isolated plugins. Design documents also contain plans and historical development notes; they are not all descriptions of current behavior.

## Development

```text
code/       Authoritative source, defaults, tests, and packaging
design/     Requirements, architecture, and development notes
images/     Project artwork
testing/    Local test data, results, and recovery material
augment/    Generated local installation; excluded from Git
data/       Personal runtime data when used by the selected layout; excluded from Git
```

During development, check the changed behavior locally. The owner tests disposable development installations. Run the full checks from `code/` before an owner-requested numbered release:

```sh
npm test
npm run check
npm run demo
```

Read [AGENTS.md](AGENTS.md) and the [self-development workflow](design/SELF-DEVELOPMENT.md). Code pushes are not releases. The release-check workflow runs only when requested and does not publish. Product installers must preserve real users' runtime files; the owner's disposable test installations do not require preservation work.

## Community

[Join the Discord](https://discord.gg/B2mkrruSZ8).
