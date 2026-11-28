# Setup and provider connections

Implemented October 22, 2026. Run `augment setup` in an interactive terminal.
The wizard selects a provider, model, and every built-in tool's enabled state.
Enter keeps the displayed value; `-` clears the model or API-key variable name.
Review the summary and type `yes` to save. Cancellation or invalid input leaves
settings untouched. Setup makes no model requests and needs no Codex installation.
Chat options such as `--demo` and `--model` are rejected by setup.

Settings remain in `config/augment.toml`. Unrelated sections and standalone comments
are preserved; edited tool/provider assignments are normalized, removing inline
comments on those assignments. Unusual TOML layouts that cannot round-trip safely
are rejected. A sibling `augment.toml.<uuid>.bak` preserves the previous file.
To restore, stop Augment and copy that backup over `config/augment.toml`.
Legacy JSON-only installations are migrated to TOML while preserving parsed settings.
The wizard detects edits made during its prompts and refuses to overwrite them.
Concurrent writers during the final file replacement are unsupported.

## Codex subscription

The default stays `type = "codex"`. Existing files without a type still select Codex.
The adapter alone discovers the executable and verifies its ChatGPT login.
Omit `model` for the runtime default. `--model` overrides it for one chat launch.
There is no automatic fallback to an HTTP service or billable API key.

## Independent HTTP connection

Configure a service implementing `/chat/completions`, non-streaming text responses,
and `response_format` with strict `json_schema`. This can be a local model server
or a hosted service; compatibility depends on both its API and selected model.
For example, [Ollama documents its OpenAI-compatible API](https://github.com/ollama/ollama/blob/main/docs/api/openai-compatibility.mdx).
No live service/model compatibility matrix has been verified for this change.

```toml
[provider]
type = "openai-compatible"
base_url = "http://localhost:11434/v1"
model = "your-installed-model"
# Optional: the environment variable NAME, never the secret itself.
# api_key_env = "AUGMENT_MODEL_API_KEY"
```

Hosted services may charge their own API account; ChatGPT subscription access is
specific to the Codex adapter. Supply credentials through the process environment
when the endpoint requires them. Setup never asks for or saves the secret.
HTTPS is required except for loopback hosts; URL credentials, query strings,
fragments, and redirects are rejected. Missing configured credentials fail before
session creation. Startup does not probe the endpoint or validate the model remotely;
connection and schema errors appear on the first model request.

The HTTP adapter sends the existing editable harnesses and response schemas for
chat, compaction, and memory modes. Augment still executes and validates all tools.
Responses have a 120-second deadline and 2 MB limit. Truncated/refused/invalid
decisions fail without executing that decision. Earlier completed actions remain.
No automatic transport retry or provider switch occurs. Existing memory-review
429 retry handling still applies. Raw HTTP error bodies are omitted to avoid
printing secrets. Usage maps prompt/completion/cached tokens when supplied.

## Extension and scope

`app/providers/index.ts` selects an adapter implementing `Provider` (`ready` is an
optional local prerequisite check; `next` returns a Augment action). Shared action
schema/parser live in `app/providers/protocol.ts`. Codex-specific authentication and
transport remain in its adapter. Native Anthropic/Gemini protocols, model discovery,
credential storage, browser/desktop capabilities, and new authentication flows are
not implemented. New adapters need not change the agent loop.

New mod packages default off without an earlier choice; existing saved choices
are preserved. Onboarding is optional: its enabled mod and reader deliver
onboarding-skill. Save agreed identity/user data, call onboarding-tool, inspect
success, then report completion. Ordinary chat does not require these capabilities,
and legacy setup permits disabling them while onboarding is pending.
Setup configures existing capabilities;
it does not install new tools. Advanced budgets and search settings remain editable
in TOML. Configuration takes effect on the next launch.

## Plan and verification

The executed plan was: add offline setup; extract shared provider protocol and add
an HTTP adapter; remove unconditional Codex installation/startup assumptions; test
saving/cancellation, transport/modes, failure handling, and existing behavior.
Development recovery copies are in the timestamped self-development backup folder
recorded in HANDOFF.md. Automated tests use temporary config files and loopback fake
servers. No paid requests or live model calls are needed for validation.
