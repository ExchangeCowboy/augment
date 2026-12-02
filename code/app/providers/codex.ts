import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Action, Provider, ProviderInput } from "../types.ts";
import { CodexServer } from "./codex-server.ts";
import { replyPreview } from "./reply-stream.ts";
import { findCodex } from "./codex-path.ts";
import { requireChatGPTLogin } from "./codex-login.ts";
export { requireChatGPTLogin } from "./codex-login.ts";
import { renderHarness } from "../harness.ts";
import { codexUsage } from "../usage.ts";
import type { ProcessResult } from "../process.ts";
import { safeDiagnosticError } from "../diagnostics.ts";

/** Codex exec reports structured service errors on stdout, sometimes with empty stderr. */
export function codexFailure(result: ProcessResult): string {
  const messages: string[] = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    try {
      const event = JSON.parse(line);
      if (!event || !["error", "turn.failed"].includes(event.type)) continue;
      const message = typeof event.error === "string" ? event.error : event.error?.message ?? event.message;
      if (typeof message === "string" && message.trim()) messages.push(message.trim());
    } catch { /* A truncated final event must not hide an earlier valid error. */ }
  }
  if (result.stderr.trim()) messages.push(result.stderr.trim());
  let detail = [...new Set(messages)].slice(-3).join("\n")
    .replace(/Bearer\s+[^\s"']+/gi, "Bearer [redacted]")
    .replace(/\bsk-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/((?:access_token|refresh_token|id_token|api_key)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
  if (detail.length > 2400) detail = detail.slice(0, 2400) + "\n[diagnostic truncated]";
  if (!detail) detail = "Codex returned no error details. The cause is unknown.";
  const rateLimited = /\b429\b|too many requests|rate.?limit/i.test(detail);
  return `Codex model request failed (exit ${result.exitCode}).\n${detail}` +
    (rateLimited ? "\nThe service reported a rate limit. Wait before retrying; /memory resumes committed indexing progress." : "") +
    "\nNo Augment tool was executed for this failed model request; earlier tool actions may have completed.";
}

import { ACTION_SCHEMA, actionSchema, correctedAction, parseAction } from "./protocol.ts";
export { ACTION_SCHEMA, parseAction } from "./protocol.ts";

/** Subscription adapter: the official Codex runtime handles ChatGPT authentication. */
export class CodexProvider implements Provider {
  executable: string;
  model?: string;
  harness: string;
  compactionHarness?: string;
  dreamHarness?: string;
  authenticated = false;
  server?: CodexServer;
  directory?: string;
  startupMs = 0;
  threadConfig: Record<string, unknown> = {};
  busy = false;
  environment:NodeJS.ProcessEnv;
  constructor(options: { harness: string; compactionHarness?: string; dreamHarness?: string; executable?: string; model?: string; environment?:NodeJS.ProcessEnv }) {
    this.executable = options.executable ?? findCodex();
    this.model = options.model;
    this.harness = options.harness;
    this.compactionHarness = options.compactionHarness;
    this.dreamHarness = options.dreamHarness;
    this.environment=options.environment??process.env;
  }
  async ready(): Promise<void> {
    if (this.server) {
      if (this.server.closed) throw new Error("Codex connection closed. Restart Augment to reconnect.");
      return;
    }
    const started = performance.now();
    await requireChatGPTLogin(this.executable,undefined,this.environment);
    this.authenticated = true;
    this.directory = await mkdtemp(join(tmpdir(), "augment-model-"));
    const env = { ...this.environment };
    delete env.OPENAI_API_KEY; delete env.CODEX_API_KEY;
    const disabled = ["shell_tool", "hooks", "plugins", "apps", "browser_use", "computer_use", "multi_agent", "multi_agent_v2", "image_generation", "view_image", "goals", "sleep_tool", "skill_search", "code_mode", "code_mode_host", "workspace_dependencies"];
    const args = ["app-server", "--listen", "stdio://", ...disabled.flatMap(name => ["--disable", name]),
      "--enable", "skip_host_skill_discovery", "-c", 'web_search="disabled"',
      "-c", 'forced_login_method="chatgpt"', "-c", 'model_provider="openai"',
      "-c", 'approval_policy="never"', "-c", 'sandbox_mode="read-only"',
      "-c", "project_doc_max_bytes=0", "-c", "notify=[]"];
    this.server = new CodexServer(this.executable, args, this.directory, env);
    try {
      await this.server.request("initialize", { clientInfo: { name: "augment_agent", version: "0.12.0" }, capabilities: { experimentalApi: true } }, 15_000);
      this.server.notify("initialized");
      // App-server has no ignore-user-config flag. Explicitly disable every configured
      // standalone MCP server before creating threads; never log the configuration.
      const { config } = await this.server.request("config/read", { includeLayers: false, cwd: this.directory }, 15_000);
      for (const name of Object.keys(config?.mcp_servers ?? {})) this.threadConfig[`mcp_servers.${name}.enabled`] = false;
      this.startupMs = performance.now() - started;
    } catch (error) { await this.close(); throw error; }
  }
  async imageCapability(){await this.ready();const result=await this.server!.request("model/list",{limit:100,includeHidden:false});const model=result.data?.find((m:any)=>this.model?(m.model===this.model||m.id===this.model):m.isDefault);return {supported:Array.isArray(model?.inputModalities)&&model.inputModalities.includes("image"),reason:"Codex selected-model image capability from native model/list (missing metadata fails closed)"};}
  async close(): Promise<void> {
    this.server?.close();
    await this.server?.stopped;
    if (this.directory) { await rm(this.directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); this.directory = undefined; }
  }
  async next(input: ProviderInput): Promise<Action> {
    return correctedAction(input, value => this.requestAction(value));
  }
  private async requestAction(input: ProviderInput): Promise<Action> {
    const outputSchema = input.mode === "dream" ? input.responseSchema ?? ACTION_SCHEMA : input.mode === "compaction" ? ACTION_SCHEMA : actionSchema(input.tools);
    const memory = input.mode === "dream";
    const harness = memory ? this.dreamHarness : input.mode === "compaction" ? this.compactionHarness : this.harness;
    if (!harness) throw new Error(`${memory ? "Memory extraction" : "Compaction"} harness is unavailable; no model request or tool execution occurred.`);
    await this.ready();
    if(input.images?.length&&!(await this.imageCapability()).supported)throw Error("Selected Codex model does not advertise image input");
    if (this.busy) throw new Error("Concurrent Codex decisions are not supported.");
    this.busy = true;
    const server = this.server!;
    const abort=()=>server.close(new Error('Provider request interrupted. No request was replayed.'));
    input.signal?.addEventListener('abort',abort,{once:true});
    if(input.signal?.aborted)abort();
    const started = performance.now();
    const prompt = renderHarness(harness, { ...input, history: [] });
    const conversation = JSON.stringify(input.history);
    input.diagnostics?.emit("provider_request_started",{providerKind:"codex",mode:input.mode??"decision",baseInstructionsCharacters:prompt.length,conversationCharacters:conversation.length,historyEntries:input.history.length,toolCount:input.tools.length});
    let threadId: string | undefined;
    let setupMs = 0, generationStarted = 0, firstTextMs: number | null = null;
    let response = "", preview = "";
    let timer: NodeJS.Timeout | undefined;
    try {
      const thread = await server.request("thread/start", {
        model: this.model, modelProvider: "openai", cwd: this.directory,
        approvalPolicy: "never", sandbox: "read-only", ephemeral: true,
        baseInstructions: prompt, developerInstructions: "", config: this.threadConfig,
      });
      threadId = thread.thread.id;
      setupMs = performance.now() - started;
      generationStarted = performance.now();
      await new Promise<void>((resolve, reject) => {
        server.onFailure = reject;
        timer = setTimeout(() => server.close(new Error("Codex model request timed out; no request was replayed.")), input.mode === "dream" ? input.timeoutMs ?? 300_000 : 120_000);
        server.onNotification = (method, params) => {
          if (params?.threadId !== threadId) return;
          if (method === "item/agentMessage/delta") {
            firstTextMs ??= performance.now() - generationStarted;
            response += params.delta;
            if (response.length > (memory ? 192_000 : 64_000)) { server.close(new Error("Codex response exceeded its limit.")); return; }
            if (!input.mode && input.onReplyPreview) {
              const next = replyPreview(response);
              if (next && next !== preview) { preview = next; input.onReplyPreview(next); }
            }
          } else if (method === "item/completed" && params.item?.type === "agentMessage") {
            if (typeof params.item.text !== "string" || params.item.text.length > (memory ? 192_000 : 64_000)) {
              server.close(new Error("Codex returned an invalid or oversized response.")); return;
            }
            response = params.item.text;
          } else if (method === "thread/tokenUsage/updated") {
            const usage = params.tokenUsage?.last;
            input.onUsage?.(codexUsage({ input_tokens: usage?.inputTokens, cached_input_tokens: usage?.cachedInputTokens, output_tokens: usage?.outputTokens }));
          } else if (method === "turn/completed") {
            if (params.turn?.status === "completed") resolve();
            else reject(new Error(codexFailure({ stdout: JSON.stringify({ type: "turn.failed", error: params.turn?.error }),
              stderr: "", exitCode: 1, signal: null, timedOut: false, truncated: false })));
          }
        };
        void server.request("turn/start", {
          threadId, input: [{ type: "text", text: conversation },...(input.images??[]).flatMap(image=>[{type:"text",text:`Image ${image.id}, conversation entry ${image.index}`},{type:"image",url:`data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`}])],
          outputSchema,
        }).catch(reject);
      });
      input.diagnostics?.emit("provider_response_received",{providerKind:"codex",mode:input.mode??"decision",responseCharacters:response.length,status:"completed"});
      try {const action=memory ? { kind: "reply" as const, message: response } : parseAction(response, input.mode ? undefined : input.tools);input.diagnostics?.emit("provider_parse_completed",{providerKind:"codex",actionKind:action.kind,responseCharacters:response.length});return action;}
      catch(error){input.diagnostics?.emit("provider_parse_failed",{providerKind:"codex",responseCharacters:response.length,error:safeDiagnosticError(error)});throw error;}
    } catch(error){input.diagnostics?.emit("provider_response_received",{providerKind:"codex",mode:input.mode??"decision",status:"failed",error:safeDiagnosticError(error)});throw error;
    } finally {
      input.signal?.removeEventListener('abort',abort);
      clearTimeout(timer);
      server.onNotification = undefined; server.onFailure = undefined;
      input.onTiming?.({ startupMs: this.startupMs, setupMs, firstTextMs,
        generationMs: generationStarted ? performance.now() - generationStarted : 0,
        promptCharacters: prompt.length + conversation.length });
      this.startupMs = 0;
      if (threadId && !server.closed) {
        try { await server.request("thread/unsubscribe", { threadId }, 10_000); }
        catch { server.close(); }
      }
      this.busy = false;
      if(input.signal?.aborted){await server.stopped;await this.close();this.server=undefined;}
    }
  }
}
