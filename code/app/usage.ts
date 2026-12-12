import type { Provider, TokenUsage, ProviderTiming } from "./types.ts";
import { DiagnosticTrace, safeDiagnosticError } from "./diagnostics.ts";

export type CallUsage = TokenUsage & { mode: "decision" | "compaction" | "memory"; elapsedMs: number; failed: boolean; timing?: ProviderTiming };
export type RunUsage = { window?: { characters: number; compactAt: number }; startedAt: string; elapsedMs: number; failed: boolean; calls: CallUsage[] };

export function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Codex input_tokens includes cached_input_tokens; never add them together. */
export function codexUsage(value: unknown): TokenUsage {
  const usage = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return { input: tokenCount(usage.input_tokens), cachedInput: tokenCount(usage.cached_input_tokens), output: tokenCount(usage.output_tokens) };
}

export function meteredProvider(provider: Provider, run: RunUsage, trace:DiagnosticTrace|(()=>DiagnosticTrace)=new DiagnosticTrace()): Provider {
  return { async next(input) {
    const started = performance.now();
    const base=typeof trace==="function"?trace():trace,providerTrace=base.child({providerId:base.id()});
    const call: CallUsage = { mode: input.mode === "dream" || input.mode === "skill-review" ? "memory" : input.mode ?? "decision", input: null, cachedInput: null, output: null, elapsedMs: 0, failed: true };
    run.calls.push(call);
    if(providerTrace.recorder)providerTrace.emit("provider_call_started",{mode:call.mode,instructionsCharacters:input.instructions.length,historyEntries:input.history.length,historyCharacters:JSON.stringify(input.history).length,toolCount:input.tools.length});
    try {
      const action = await provider.next({ ...input, diagnostics:providerTrace, onTiming: timing => { call.timing = timing; input.onTiming?.(timing); }, onUsage: usage => {
        call.input = tokenCount(usage.input);
        call.cachedInput = tokenCount(usage.cachedInput);
        call.output = tokenCount(usage.output);
        input.onUsage?.(usage);
      } });
      call.failed = false;
      providerTrace.emit("provider_call_completed",{mode:call.mode,durationMs:performance.now()-started,actionKind:action.kind,inputTokens:call.input,cachedInputTokens:call.cachedInput,outputTokens:call.output});
      return action;
    } catch(error){providerTrace.emit("provider_call_failed",{mode:call.mode,durationMs:performance.now()-started,inputTokens:call.input,cachedInputTokens:call.cachedInput,outputTokens:call.output,error:safeDiagnosticError(error)});throw error;}
    finally { call.elapsedMs = performance.now() - started; }
  } };
}

/** Projection only: the native run/call ledger remains the sole token authority.
 * Cached input is already included in input. Totals are not context occupancy. */
export function conversationUsage(runs:RunUsage[],inFlight=false){
 const total=(selected:RunUsage[]):TokenUsage=>{
  const calls=selected.flatMap(run=>Array.isArray(run.calls)?run.calls:[]);
  const sum=(key:keyof TokenUsage)=>{if(!calls.length||calls.some(call=>tokenCount(call[key])===null))return null;const n=calls.reduce((n,call)=>n+call[key]!,0);return Number.isSafeInteger(n)?n:null;};
  return {input:sum('input'),cachedInput:sum('cachedInput'),output:sum('output')};
 };
 const completed=inFlight?runs.slice(0,-1):runs;
 return {lastTurn:total(completed.slice(-1)),conversation:total(runs),inFlight};
}

/** Last decision per run. This is the harness's character budget, not model tokens. */
export function contextSamples(runs: RunUsage[]) {
  const offset = Math.max(0, runs.length - 32);
  return runs.slice(offset).map((run, i) => {
    const size = tokenCount(run.window?.characters);
    const threshold = tokenCount(run.window?.compactAt);
    const totals = conversationUsage([run]).conversation;
    return { turn: offset + i + 1, characters: size, compactAt: threshold || null,
      input: totals.input, output: totals.output };
  });
}

export function usageSummary(runs: RunUsage[]): string {
  if (!runs.length) return "No runs yet.";
  const run = runs.at(-1)!;
  const lines = [`Latest run: ${(run.elapsedMs / 1000).toFixed(1)}s${run.failed ? " (failed)" : ""}`];
  for (const mode of ["decision", "compaction", "memory"] as const) {
    const calls = run.calls.filter(call => call.mode === mode);
    const total = (key: keyof TokenUsage): string => {
      if (!calls.length) return "n/a";
      if (calls.some(call => call[key] === null)) return "unknown";
      const sum = calls.reduce((sum, call) => sum + call[key]!, 0);
      return Number.isSafeInteger(sum) ? String(sum) : "unknown";
    };
    const uncached=calls.length && calls.every(c=>c.input!==null&&c.cachedInput!==null&&c.cachedInput<=c.input) ? calls.reduce((n,c)=>n+c.input!-c.cachedInput!,0) : null;
    lines.push(`${mode === "decision" ? "Decisions" : mode === "memory" ? "Memory extraction" : "Compaction"}: ${calls.length} calls, ${(calls.reduce((sum, call) => sum + call.elapsedMs, 0) / 1000).toFixed(1)}s; input ${total("input")}, cached ${total("cachedInput")}, uncached ${uncached===null?'unknown':Number.isSafeInteger(uncached)?uncached:'unknown'}, output ${total("output")}`);
  }
  lines.push("Provider-reported tokens, not estimates. Cached tokens are included in input totals; uncached = input − cached when both are known. A call includes any structured-action correction attempts.");
  for (const call of run.calls) {
    const t = call.timing;
    if (t) lines.push(`Codex timing: startup ${(t.startupMs / 1000).toFixed(2)}s (once per connection, possibly before turn); setup ${(t.setupMs / 1000).toFixed(2)}s; first text ${t.firstTextMs === null ? "n/a" : (t.firstTextMs / 1000).toFixed(2) + "s"}; generation ${(t.generationMs / 1000).toFixed(2)}s; prompt ${t.promptCharacters} characters. First text includes network/service waiting.`);
  }
  return lines.join("\n");
}
