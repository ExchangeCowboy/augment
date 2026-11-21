# Augment

Augment is an inspectable personal AI agent: conversation, tools, local memory, a Markdown Cortex, on-demand skills, mods, and agent-to-agent communication. Tim Williams built this.

## Current shape
- Node.js 24 or newer, TypeScript source run directly.
- Terminal chat and native browser chat; optional voice/avatar paths.
- Codex with the user's ChatGPT login, or a configured OpenAI-compatible endpoint capable of Augment's structured response protocol.
- Local configuration, identity, memories, history and workspace.
- Self-contained mods, enabled/disabled at restart.
- A2A peers and read-only Backchatter. Peer content is data, not owner authorization.

The project is alpha software. Supported-platform claims must match actual release tests. Tools run with the host account's permissions; this is not a sandbox. Filesystem security levels remain a design requirement, not a delivered boundary.

## Development
[AGENTS.md](../AGENTS.md) defines three levels: building, owner testing on disposable installations, and numbered GitHub releases. Keep changes focused, use Git for source history, and publish releases only at the owner's request. Plans are not authorization to add features.

See [ARCHITECTURE.md](ARCHITECTURE.md), [REFERENCE.md](REFERENCE.md), [MODS.md](MODS.md) and [VERIFICATION.md](VERIFICATION.md).
