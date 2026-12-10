import { readFile, lstat } from "node:fs/promises";
import { parseConfig, type ProviderSettings } from "../config.ts";
import type { Action, Provider, ProviderInput } from "../types.ts";
import type { Harnesses } from "./index.ts";
import { renderHarness } from "../harness.ts";
import { ACTION_SCHEMA, actionSchema, correctedAction, InvalidActionResponse, parseAction } from "./protocol.ts";
import { safeDiagnosticError } from "../diagnostics.ts";
import { Agent, fetch, type Response } from 'undici';
import { ProviderFailure, transportFailure } from './failure.ts';

/** Explicit HTTP transport; never discovers Codex or falls back to another service. */
export class HttpProvider implements Provider {
  settings: ProviderSettings;
  harnesses: Harnesses;
  constructor(settings: ProviderSettings, harnesses: Harnesses) {
    this.settings = parseConfig({ provider: { ...settings, type: "openai-compatible" } }).provider;
    this.harnesses = harnesses;
  }
  async imageCapability(){return {supported:this.settings.vision===true,reason:this.settings.vision===true?"HTTP image_url transport explicitly enabled for configured model":"Image capability unknown/disabled: explicitly configure provider.vision=true only for a vision model"};}
  private key?: string;
  // Generation has no implicit wall/idle deadline. Connection establishment is
  // still bounded; Stop/shutdown and explicit job deadlines own cancellation.
  private transport = new Agent({connect:{timeout:10_000},headersTimeout:0,bodyTimeout:0});
  async close():Promise<void>{await this.transport.destroy();}
  async ready(): Promise<void> {
    if(this.settings.api_key_file) {
      try {
        const info=await lstat(this.settings.api_key_file);
        if(!info.isFile() || (info.mode & 0o077)!==0 || (process.getuid && info.uid!==process.getuid())) throw new Error();
        this.key=(await readFile(this.settings.api_key_file,"utf8")).trim();
        if(!this.key || /[\r\n]/.test(this.key)) throw new Error();
      } catch { throw new Error("Cannot read private API key file. Run augment config to repair it."); }
    }
    if (this.settings.api_key_env && !process.env[this.settings.api_key_env]?.trim()) throw new Error(`Set environment variable ${this.settings.api_key_env} before starting Augment. No request was sent.`);
  }
  async next(input: ProviderInput): Promise<Action> {
    return correctedAction(input, value => this.requestAction(value));
  }
  private async requestAction(input: ProviderInput): Promise<Action> {
    if(input.images?.length&&!(await this.imageCapability()).supported)throw Error((await this.imageCapability()).reason);
    await this.ready();
    const memory = input.mode === "dream";
    const harness = memory ? this.harnesses.dreamHarness : input.mode === "compaction" ? this.harnesses.compactionHarness : this.harnesses.harness;
    if(!harness)throw Error('Selected provider harness unavailable.');
    const schema = input.mode === "compaction" ? ACTION_SCHEMA : actionSchema(input.tools);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const key=this.key ?? (this.settings.api_key_env ? process.env[this.settings.api_key_env] : undefined);
    if(key) headers.Authorization = `Bearer ${key}`;
    let response: Response;const prompt=renderHarness(harness,input);
    const timeoutMs=input.timeoutMs??(memory?300_000:undefined);
    const deadline=timeoutMs===undefined?undefined:AbortSignal.timeout(timeoutMs);
    const signals=[input.signal,deadline].filter((s):s is AbortSignal=>!!s);
    const signal=signals.length?AbortSignal.any(signals):undefined;
    input.diagnostics?.emit("provider_request_started",{providerKind:"http",mode:input.mode??"decision",promptCharacters:prompt.length,historyEntries:input.history.length,toolCount:input.tools.length});
    try {
      response = await fetch(this.settings.base_url!.replace(/\/$/, "") + "/chat/completions", {
        method: "POST", headers, redirect: "error", signal, dispatcher:this.transport,
        body: JSON.stringify({ model: this.settings.model, stream: false,
          messages: [{ role: "user", content: input.images?.length ? [{type:"text",text:prompt},...input.images.flatMap(image=>[{type:"text",text:`Image ${image.id}, conversation entry ${image.index}`},{type:"image_url",image_url:{url:`data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`}}])] : prompt }],
          response_format: { type: "json_schema", json_schema: { name: "augment_response", strict: true, schema } },
        }),
      });
    } catch(error) { input.diagnostics?.emit("provider_response_received",{providerKind:"http",status:"failed",error:safeDiagnosticError(error)});throw transportFailure(error,signal); }
    if (!response.ok) {
      await response.body?.cancel();
      input.diagnostics?.emit("provider_response_received",{providerKind:"http",status:"failed",httpStatus:response.status});
      throw new ProviderFailure('http',response.status);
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
          let part;try{part=await reader.read();}catch(error){throw transportFailure(error,signal);}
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
      input.diagnostics?.emit("provider_response_received",{providerKind:"http",status:"completed",httpStatus:response.status,responseCharacters:choice.message.content.length,responseBytes:body.length});
      const action=parseAction(choice.message.content, input.mode === 'compaction' ? undefined : input.tools);input.diagnostics?.emit("provider_parse_completed",{providerKind:"http",actionKind:action.kind,responseCharacters:choice.message.content.length});return action;
    } catch (error) {
      input.diagnostics?.emit("provider_parse_failed",{providerKind:"http",responseBytes:body.length,error:safeDiagnosticError(error)});
      if (error instanceof InvalidActionResponse) throw error;
      if (error instanceof ProviderFailure) throw error;
      if(signal?.aborted)throw transportFailure(error,signal);
      throw new ProviderFailure('invalid-response');
    }
  }
}
