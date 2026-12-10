import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";

export type DiagnosticEventName =
  | "turn_started" | "turn_completed" | "turn_failed"
  | "decision_started" | "decision_completed" | "decision_failed"
  | "context_assembled" | "compaction_started" | "compaction_retrying" | "compaction_completed"
  | "provider_call_started" | "provider_call_completed" | "provider_call_failed"
  | "provider_ready_started" | "provider_ready_completed" | "provider_ready_failed"
  | "provider_attempt_started" | "provider_attempt_completed" | "provider_attempt_failed" | "provider_correction"
  | "provider_request_started" | "provider_response_received" | "provider_parse_completed" | "provider_parse_failed"
  | "tool_dispatch_started" | "tool_dispatch_completed" | "tool_dispatch_failed"
  | "memory_write_started" | "memory_write_completed" | "memory_write_failed"
  | "frontend_delivery" | "runtime_state";

export type SafeDiagnosticError = {
  name: string;
  category: string;
  fingerprint: string;
  summary: string;
  statusCode?: number;
  limitBoundary?:'answer'|'reasoning'|'frame'|'wire'|'body';
  frames: string[];
};

export type DiagnosticFields = {
  [key: string]: string | number | boolean | null | SafeDiagnosticError | undefined;
};

export type DiagnosticEvent = DiagnosticFields & {
  type: DiagnosticEventName;
  runId?: string;
  sessionId?: string;
  turnId?: string;
  decisionId?: string;
  providerId?: string;
  toolId?: string;
};

export interface DiagnosticsRecorder {
  readonly runId: string;
  emit(event: DiagnosticEvent): void;
}

const SAFE_NAME = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$/;
export function diagnosticLabel(value: unknown, fallback = "unknown"): string {
  return typeof value === "string" && SAFE_NAME.test(value) ? value : fallback;
}

/** Error text can contain provider payloads, prompts, paths, or credentials. Record a
 * stable fingerprint and a deliberately coarse category instead of the raw message. */
export function safeDiagnosticError(error: unknown): SafeDiagnosticError {
  const value = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Unknown error");
  const raw = String(value.message ?? "");
  const status = raw.match(/\bHTTP\s+(\d{3})\b/i)?.[1] ?? raw.match(/\b(status|code)\D{0,8}(\d{3})\b/i)?.[2];
  const category = /rate.?limit|too many requests|\b429\b/i.test(raw) ? "rate_limit"
    : /timed?\s*out|timeout/i.test(raw) ? "timeout"
    : /auth|login|credential|unauthorized|forbidden|\b401\b|\b403\b/i.test(raw) ? "authentication"
    : /connection|network|socket|closed|exited|ECONN/i.test(raw) ? "connection"
    : /invalid|parse|schema|structured|unreadable|oversized/i.test(raw) ? "invalid_response"
    : /context|compact|token|limit|too large|exceeded/i.test(raw) ? "context_limit"
    : /tool|dispatch/i.test(raw) ? "tool"
    : /memory|persist|database|sqlite/i.test(raw) ? "persistence"
    : /permission|access|EACCES|EPERM/i.test(raw) ? "access"
    : /ENOENT|filesystem|file|directory/i.test(raw) ? "filesystem"
    : "unknown";
  const summaries: Record<string,string> = {
    rate_limit:"Service rate limit",timeout:"Operation timed out",authentication:"Authentication or authorization failure",
    connection:"Connection or child process failure",invalid_response:"Invalid or unreadable provider response",
    context_limit:"Context or size limit failure",tool:"Tool dispatch failure",persistence:"Persistence failure",
    access:"Access denied",filesystem:"Filesystem failure",unknown:"Unclassified failure",
  };
  const frames: string[] = [];
  for (const line of String(value.stack ?? "").split(/\r?\n/).slice(1)) {
    const match = line.match(/(?:\(|\s)([^\s()]+):(\d+):(\d+)\)?$/);
    if (!match) continue;
    const file = basename(match[1].replace(/^file:\/\//,""));
    if (!/^[a-zA-Z0-9_.-]{1,100}$/.test(file)) continue;
    frames.push(`${file}:${match[2]}:${match[3]}`);
    if (frames.length === 6) break;
  }
  const boundary=(value as Error&{limitBoundary?:unknown}).limitBoundary;
  return {
    name: diagnosticLabel(value.name, "Error"), category,
    ...(typeof boundary==='string'&&['answer','reasoning','frame','wire','body'].includes(boundary)?{limitBoundary:boundary as SafeDiagnosticError['limitBoundary']} : {}),
    fingerprint: createHash("sha256").update(`${value.name}\0${raw}`).digest("hex").slice(0,16),
    summary: summaries[category], ...(status ? {statusCode:Number(status)} : {}), frames,
  };
}

export class DiagnosticTrace {
  recorder?: DiagnosticsRecorder;
  ids: Pick<DiagnosticEvent,"runId"|"sessionId"|"turnId"|"decisionId"|"providerId"|"toolId">;
  constructor(recorder?: DiagnosticsRecorder, ids: DiagnosticTrace["ids"] = {}) {
    this.recorder=recorder;this.ids={...(recorder?{runId:recorder.runId}:{}),...ids};
  }
  child(ids: Partial<DiagnosticTrace["ids"]>): DiagnosticTrace { return new DiagnosticTrace(this.recorder,{...this.ids,...ids}); }
  id(): string { return randomUUID(); }
  emit(type: DiagnosticEventName, fields: DiagnosticFields = {}): void {
    try { this.recorder?.emit({type,...this.ids,...fields}); } catch { /* Diagnostics never fails user work. */ }
  }
}
