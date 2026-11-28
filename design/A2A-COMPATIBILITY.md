# A2A compatibility

Augment pins `@a2a-js/sdk` in `code/package.json` and the lockfile. The implementation includes explicit compatibility handling for A2A peers; an Agent Card or declared protocol version is not proof of an authenticated task exchange.

Inspect `code/mods/a2a/tools/a2a/client.ts`, the A2A service code and the relevant synthetic tests for exact supported operations. Test peers use fixture identities and loopback endpoints, not real credentials. Backchatter support must be negotiated independently of ordinary A2A support.

Unknown outcomes require reconciliation under the original message/task identity, not a blind retry. The read-only viewer does not execute requests. See [A2A-BACKCHATTER.md](A2A-BACKCHATTER.md) and [A2A-CORRECTIONS.md](A2A-CORRECTIONS.md).
