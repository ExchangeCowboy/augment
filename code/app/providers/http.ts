import { parseConfig, type ProviderSettings } from "../config.ts";
import type { Action, Provider, ProviderInput } from "../types.ts";
import type { Harnesses } from "./index.ts";
import { renderHarness } from "../harness.ts";
import { ACTION_SCHEMA, parseAction } from "./protocol.ts";
import { MEMORY_BATCH_SCHEMA, MEMORY_EXTRACTION_SCHEMA } from "../memory-review.ts";

/** Explicit HTTP transport; never discovers Codex or falls back to another service. */
export class HttpProvider implements Provider {
  settings: ProviderSettings;
  harnesses: Harnesses;
  constructor(settings: ProviderSettings, harnesses: Harnesses) {
    this.settings = parseConfig({ provider: { ...settings, type: "openai-compatible" } }).provider;
    this.harnesses = harnesses;
  }
  async ready(): Promise<void> {
    if (this.settings.api_key_env && !process.env[this.settings.api_key_env]?.trim()) throw new Error(`Set environment variable ${this.settings.api_key_env} before starting Augment. No request was sent.`);
  }
  async next(input: ProviderInput): Promise<Action> {
    await this.ready();
    const memory = input.mode === "memory" || input.mode === "memory_batch";
    const harness = memory ? this.harnesses.memoryHarness : input.mode === "compaction" ? this.harnesses.compactionHarness : this.harnesses.harness;
    const schema = input.mode === "memory_batch" ? MEMORY_BATCH_SCHEMA : memory ? MEMORY_EXTRACTION_SCHEMA : ACTION_SCHEMA;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.settings.api_key_env) headers.Authorization = `Bearer ${process.env[this.settings.api_key_env]}`;
    let response: Response;
    try {
      response = await fetch(this.settings.base_url!.replace(/\/$/, "") + "/chat/completions", {
        method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({ model: this.settings.model, stream: false,
          messages: [{ role: "user", content: renderHarness(harness, input) }],
          response_format: { type: "json_schema", json_schema: { name: "augment_response", strict: true, schema } },
        }),
      });
    } catch { throw new Error("Provider connection failed or timed out. No Augment tool was executed for this request."); }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Provider HTTP ${response.status}. Check endpoint, model, credentials, and structured-output support. No Augment tool was executed for this request.`);
    }
    // Bound streamed response size, including memory batches. Never echo raw service errors.
    let body = "";
    try {
      if (!response.body) throw new Error();
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > 2_000_000) { await reader.cancel(); throw new Error(); }
          body += decoder.decode(part.value, { stream: true });
        }
        body += decoder.decode();
      } finally { reader.releaseLock(); }
      const data = JSON.parse(body);
      const choice = data.choices?.[0];
      if (choice?.finish_reason !== "stop" || choice.message?.refusal || typeof choice.message?.content !== "string") throw new Error();
      const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
      input.onUsage?.({ input: count(data.usage?.prompt_tokens), output: count(data.usage?.completion_tokens), cachedInput: count(data.usage?.prompt_tokens_details?.cached_tokens) });
      if (memory) { JSON.parse(choice.message.content); return { kind: "reply", message: choice.message.content }; }
      return parseAction(choice.message.content);
    } catch { throw new Error("Provider returned an incomplete, invalid, oversized, or unreadable response; nothing was executed for this request."); }
  }
}
