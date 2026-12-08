import type { Action, ProviderInput, ToolSpec, TokenUsage, ProviderTiming } from "../types.ts";
import { readFile } from "node:fs/promises";
import { safeDiagnosticError } from "../diagnostics.ts";
import {argumentIssues,argumentFeedback} from '../tool-validation.ts';
import {cortexArguments} from '../cortex-arguments.ts';

// Legacy reply-only compaction contract and direct fixture compatibility.
export const ACTION_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["reply", "tool"] },
    message: { type: "string" }, tool: { type: "string" }, arguments: { type: "string" },
  }, required: ["kind", "message", "tool", "arguments"],
};

type Schema = Record<string, any>;
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const supported = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "const", "anyOf", "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems", "description", "title"]);

/** Match advertised schemas without coercing strings, dropping keys or repairing JSON. */
function matches(value: unknown, s: Schema): boolean {
  if (s.anyOf && !s.anyOf.some((child: Schema) => matches(value, child))) return false;
  if (s.enum && !s.enum.some((v: unknown) => JSON.stringify(v) === JSON.stringify(value))) return false;
  if (Object.hasOwn(s, "const") && JSON.stringify(value) !== JSON.stringify(s.const)) return false;
  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t: string) => t === "null" ? value === null : t === "object" ? object(value) : t === "array" ? Array.isArray(value) : t === "integer" ? Number.isInteger(value) : t === "number" ? typeof value === "number" && Number.isFinite(value) : typeof value === t)) return false;
  }
  if (object(value)) {
    if ((s.required ?? []).some((key: string) => !Object.hasOwn(value, key))) return false;
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(s.properties ?? {}, key)) { if (!matches(child, s.properties[key])) return false; }
      else if (s.additionalProperties === false) return false;
      else if (object(s.additionalProperties) && !matches(child, s.additionalProperties)) return false;
    }
  }
  if (Array.isArray(value) && ((s.minItems !== undefined && value.length < s.minItems) || (s.maxItems !== undefined && value.length > s.maxItems) || (s.items && value.some(v => !matches(v, s.items))))) return false;
  if (typeof value === "string" && ((s.minLength !== undefined && [...value].length < s.minLength) || (s.maxLength !== undefined && [...value].length > s.maxLength))) return false;
  if (typeof value === "number" && ((s.minimum !== undefined && value < s.minimum) || (s.maximum !== undefined && value > s.maximum))) return false;
  return true;
}

/** Codex strict output requires closed objects and every property required.
 * Optional fields use null only when the original schema does not admit null.
 * That wire sentinel is removed before validation/dispatch, never from arrays or
 * required/nullable data. Unsupported custom schemas fail before sending a request.
 */
function strictSchema(s: Schema): Schema {
  if (!object(s) || Object.keys(s).some(key => !supported.has(key))) throw Error("Unsupported advertised tool schema; no model request was sent.");
  if (Array.isArray(s.type)) return { anyOf: s.type.map((type: string) => strictSchema(type === "null" ? { type, ...(s.enum ? { enum: s.enum } : {}), ...(Object.hasOwn(s, "const") ? { const: s.const } : {}) } : { ...s, type })) };
  if ((s.type === undefined && !s.anyOf) || (s.type !== undefined && !["object", "array", "string", "integer", "number", "boolean", "null"].includes(s.type))) throw Error("Unsupported advertised tool schema type; no model request was sent.");
  const result = { ...s };
  if (s.type === "object") {
    if (s.additionalProperties !== false) throw Error("Tool output schemas require closed objects; no model request was sent.");
    result.properties = Object.fromEntries(Object.entries(s.properties ?? {}).map(([key, child]) => {
      const schema = strictSchema(child as Schema);
      return [key, !(s.required ?? []).includes(key) && !matches(null, child as Schema) ? { anyOf: [schema, { type: "null" }] } : schema];
    }));
    result.required = Object.keys(result.properties);
  }
  if (s.items) result.items = strictSchema(s.items);
  if (s.anyOf) result.anyOf = s.anyOf.map(strictSchema);
  return result;
}
function decode(value: any, s: Schema): any {
  if (Array.isArray(s.type)) return decode(value, { ...s, type: s.type.find((type: string) => matches(value, { type })) });
  if (s.anyOf) {
    for (const child of s.anyOf) {
      const decoded = decode(value, child);
      if (matches(decoded, child)) return decoded;
    }
  }
  if (object(value) && s.type === "object") {
    return Object.fromEntries(Object.entries(value).filter(([key, v]) => !(v === null && Object.hasOwn(s.properties ?? {}, key) && !(s.required ?? []).includes(key) && !matches(null, s.properties[key]))).map(([key, v]) => [key, Object.hasOwn(s.properties ?? {}, key) ? decode(v, s.properties[key]) : v]));
  }
  if (Array.isArray(value) && s.items) return value.map(v => decode(v, s.items));
  return value;
}
const closed = (properties: Schema): Schema => ({ type: "object", additionalProperties: false, properties, required: Object.keys(properties) });
export function actionSchema(tools: ToolSpec[]): Schema {
  return closed({ action: { anyOf: [
    closed({ kind: { type: "string", enum: ["reply"] }, message: { type: "string" } }),
    ...tools.map(tool => closed({ kind: { type: "string", enum: ["tool"] }, tool: { type: "string", enum: [tool.name] }, arguments: strictSchema(tool.parameters as Schema) })),
  ] } });
}

export class InvalidActionResponse extends Error {
  readonly feedback?:string;
  constructor(feedback?:string) { super(feedback??"Provider returned an invalid action or tool arguments. This response executed no tool; earlier actions may have completed. Inspect tool results before retrying."); this.feedback=feedback; }
}
export function parseAction(text: string, tools?: ToolSpec[]): Action {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new InvalidActionResponse(); }
  if (!object(value)) throw new InvalidActionResponse();
  // Legacy envelopes are accepted for old offline fixtures/reply-only compaction.
  // Current tool requests must match the advertised structured object envelope.
  const wrapped = Object.hasOwn(value, "action");
  const action = wrapped ? value.action : value;
  if (!object(action)) throw new InvalidActionResponse();
  if (tools && action.kind==='tool' && typeof action.tool==='string' && action.tool.startsWith('vault-')) {
    const spec=tools.find(tool=>tool.name===action.tool);
    if(spec){const issues=argumentIssues(decode(action.arguments,spec.parameters as Schema),spec.parameters as Schema);if(issues.length)throw new InvalidActionResponse(argumentFeedback(spec,issues));}
  }
  // Cortex chooses its action before validating values. Declared inactive
  // fields are ignored, including malformed values; unknown keys still fail.
  if(wrapped && tools && action.kind==='tool' && action.tool==='cortex' && tools.some(tool=>tool.name==='cortex') && object(action.arguments)) {
    try {
      const selected=cortexArguments(action.arguments),spec=tools.find(tool=>tool.name==='cortex')!;
      action.arguments=Object.fromEntries(Object.keys((spec.parameters as Schema).properties).map(key=>[key,Object.hasOwn(selected,key)?selected[key]:null]));
    } catch(error) {throw new InvalidActionResponse(error instanceof Error?error.message:undefined);}
  }
  if (wrapped && tools && !matches(value, actionSchema(tools))) {
    const spec=tools.find(tool=>tool.name===action.tool&&tool.name.startsWith('vault-'));
    throw new InvalidActionResponse(spec?argumentFeedback(spec,['action: expected the advertised closed {action:{kind:"tool",tool,arguments}} envelope and required wire fields']):undefined);
  }
  if (action.kind === "reply" && typeof action.message === "string" && action.message.trim()) return { kind: "reply", message: action.message };
  if (action.kind === "tool" && typeof action.tool === "string") {
    let args = action.arguments;
    if (tools) {
      const spec = tools.find(tool => tool.name === action.tool);
      if (!wrapped || !spec || !object(args)) throw new InvalidActionResponse(spec&&spec.name.startsWith('vault-')?argumentFeedback(spec,['action: use {action:{kind:"tool",tool,arguments}} with object arguments']):undefined);
      args = decode(args, spec.parameters as Schema);
      if (!matches(args, spec.parameters as Schema)) throw new InvalidActionResponse();
    } else if (typeof args === "string") {
      try { args = JSON.parse(args); } catch { throw new InvalidActionResponse(); }
    }
    if (object(args)) return { kind: "tool", tool: action.tool, arguments: args };
  }
  throw new InvalidActionResponse();
}

/** Only completed, rejected actions are correctable. Never replay transport errors
 * or dispatch tools here. Feedback contains no rejected response/private payload.
 */
export async function correctedAction(input: ProviderInput, request: (input: ProviderInput) => Promise<Action>): Promise<Action> {
  const usages: TokenUsage[] = [], timings: ProviderTiming[] = [];
  let correction='';
  for (let attempt = 0; ; attempt++) {
    input.signal?.throwIfAborted();
    const started=performance.now();input.diagnostics?.emit("provider_attempt_started",{attempt:attempt+1});
    usages[attempt] = { input: null, cachedInput: null, output: null };
    // Invalidate prior totals before a retry: a failed attempt may report no usage.
    if(attempt)input.onUsage?.({input:null,cachedInput:null,output:null});
    const current: ProviderInput = { ...input,
      instructions: attempt ? input.instructions + "\n\n" + await readFile(new URL("../prompts/runtime/action-correction.md", import.meta.url), "utf8") + '\n'+correction : input.instructions,
      onUsage: usage => {
        usages[attempt] = usage;
        const sum = (key: keyof TokenUsage) => usages.some(v => v[key] === null) ? null : usages.reduce((n, v) => n + v[key]!, 0);
        input.onUsage?.({ input: sum("input"), cachedInput: sum("cachedInput"), output: sum("output") });
      },
      onTiming: timing => {
        timings[attempt] = timing;
        const sum = (key: "startupMs" | "setupMs" | "generationMs" | "promptCharacters") => timings.reduce((n, v) => n + v[key], 0);
        input.onTiming?.({ startupMs: sum("startupMs"), setupMs: sum("setupMs"), generationMs: sum("generationMs"), promptCharacters: sum("promptCharacters"), firstTextMs: timings[0].firstTextMs });
      },
    };
    try { const action=await request(current);input.diagnostics?.emit("provider_attempt_completed",{attempt:attempt+1,durationMs:performance.now()-started,actionKind:action.kind});return action; }
    catch (error) {
      input.diagnostics?.emit("provider_attempt_failed",{attempt:attempt+1,durationMs:performance.now()-started,error:safeDiagnosticError(error)});
      if (input.signal?.aborted || input.mode || !(error instanceof InvalidActionResponse) || attempt >= 2) throw error;
      if(error instanceof InvalidActionResponse)correction=error.message;
      input.diagnostics?.emit("provider_correction",{attempt:attempt+1,reason:"invalid_action",...(error.feedback?{validationFeedback:error.feedback}:{})});
    }
  }
}
