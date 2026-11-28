export const EVENT_KINDS = ["request", "receipt", "progress", "result", "question", "answer", "notice"] as const;
export type EventKind = typeof EVENT_KINDS[number];
export interface ChannelEvent {
  version: 1; channel_id: string; message_id: string; origin_agent_id: string; origin_sequence: number;
  sender_agent_id: string; recipient_agent_id: string; conversation_id: string; task_id?: string;
  in_reply_to?: string; kind: EventKind; response_required: boolean; text: string; occurred_at: string;
}
/** Constructed by the authenticated handler, NEVER decoded from a message. */
export interface IngressAuthority {
  authenticatedPeerId: string; localAgentId: string; route: "direct" | "observation";
}
export function validateId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) throw new Error("Invalid A2A identifier");
}
export function validateAgentId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value)) throw new Error("Invalid A2A agent name");
}
export function validateEvent(input: unknown, authority: IngressAuthority): ChannelEvent {
  validateAgentId(authority.authenticatedPeerId); validateAgentId(authority.localAgentId);
  if (!["direct", "observation"].includes(authority.route)) throw new Error("Invalid ingress authority");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid event object");
  const e = input as Record<string, unknown>;
  const required = ["version", "channel_id", "message_id", "origin_agent_id", "origin_sequence", "sender_agent_id", "recipient_agent_id", "conversation_id", "kind", "response_required", "text", "occurred_at"];
  const optional = ["task_id", "in_reply_to"];
  if (required.some(k => !Object.hasOwn(e, k)) || Object.keys(e).some(k => !required.includes(k) && !optional.includes(k))) throw new Error("Invalid event fields");
  for (const key of ["channel_id", "message_id", "conversation_id"]) validateId(e[key]);
  for (const key of optional) if (Object.hasOwn(e, key)) validateId(e[key]);
  for (const key of ["origin_agent_id", "sender_agent_id", "recipient_agent_id"]) validateAgentId(e[key]);
  // Until attested relaying exists, accept only records obtained from their authenticated origin.
  if (e.sender_agent_id !== authority.authenticatedPeerId || e.origin_agent_id !== authority.authenticatedPeerId) throw new Error("Authenticated sender/origin mismatch");
  if (e.version !== 1 || !Number.isSafeInteger(e.origin_sequence) || (e.origin_sequence as number) < 1) throw new Error("Invalid version or sequence");
  if (!EVENT_KINDS.includes(e.kind as EventKind) || typeof e.response_required !== "boolean") throw new Error("Invalid response policy");
  if (e.response_required && e.kind !== "request" && e.kind !== "question") throw new Error("Only requests/questions may require response");
  if (typeof e.text !== "string" || !e.text.isWellFormed() || [...e.text].length > 240 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(e.text)) throw new Error("Unsafe or oversized event text");
  const prefix = `@${e.recipient_agent_id}`;
  if (e.text !== prefix && !e.text.startsWith(prefix + " ")) throw new Error("Recipient prefix mismatch");
  if (typeof e.occurred_at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.occurred_at) || !Number.isFinite(Date.parse(e.occurred_at)) || new Date(e.occurred_at).toISOString() !== e.occurred_at) throw new Error("Invalid event instant");
  return Object.freeze({ ...e }) as unknown as ChannelEvent;
}
export function shouldEnqueue(input: unknown, authority: IngressAuthority): boolean {
  const e = validateEvent(input, authority);
  return authority.route === "direct" && e.recipient_agent_id === authority.localAgentId && e.response_required && (e.kind === "request" || e.kind === "question");
}
/** Eligibility only: emit a receipt AFTER the store's durable commit, never here. */
export function shouldReceipt(input: unknown, authority: IngressAuthority): boolean {
  return shouldEnqueue(input, authority);
}
