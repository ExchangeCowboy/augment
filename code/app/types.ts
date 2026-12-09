export type Arguments = Record<string, unknown>;
// Runtime admission metadata only; never inferred from a transcript or identity.
export type CommunicationSurface = 'TUI' | 'WebUI' | 'CLI' | 'Avatar' | 'background' | 'peer' | 'unknown';
export type Entry = { role: "user" | "assistant" | "tool"; content: string; images?:{id:string;chat:string}[]; files?:{id:string;chat:string}[]; memoryPosition?:number; memoryId?:string; origin?: "memory_review" };
export type Action =
  | { kind: "reply"; message: string; images?:{id:string;chat:string}[]; files?:{id:string;chat:string}[] }
  | { kind: "tool"; tool: string; arguments: Arguments };
export type ToolResult = { ok: boolean; data?: unknown; error?: string };
export type ToolSpec = { name: string; description: string; parameters: unknown; usageSkill?: string; commandSkill?: true | string[] };
export type TokenUsage = { input: number | null; cachedInput: number | null; output: number | null };
export type ProviderTiming = { startupMs: number; setupMs: number; firstTextMs: number | null; generationMs: number; promptCharacters: number };
export type ProviderDiagnostic = { emit(type: import("./diagnostics.ts").DiagnosticEventName, fields?: import("./diagnostics.ts").DiagnosticFields):void };
export type ProviderImage = {id:string;index:number;mime:string;bytes:Uint8Array};
export type ProviderInput = { images?:readonly ProviderImage[]; instructions: string; history: readonly Entry[]; tools: ToolSpec[]; mode?: "compaction" | "dream"; responseSchema?: Record<string, unknown>; timeoutMs?: number; signal?:AbortSignal; onUsage?: (usage: TokenUsage) => void; onTiming?: (timing: ProviderTiming) => void; onReplyPreview?: (text: string) => void; diagnostics?:ProviderDiagnostic };
export interface Provider { imageCapability?():Promise<{supported:boolean;reason:string}>; ready?(): Promise<void>; close?(): Promise<void>; next(input: ProviderInput): Promise<Action> }
export type Event = { type: "tool_requested" | "tool_result"; name: string; skillName?: string; goal?: string; result?: ToolResult }
  | {type:'process_status';id:string;state:import('./managed-process.ts').ProcessState;text:string}
  | { type: "context_compaction"; phase: "started" | "retrying" | "completed"; before: number; after?: number; detail?: string }
  | { type: "reply_preview"; text: string }
  | { type: "skill_change"; text:string; failure?:boolean;session?:string; receipt?:{id:string;name:string;action:string;summary:string} };
