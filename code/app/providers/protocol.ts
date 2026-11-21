import type { Action } from "../types.ts";

export const ACTION_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["reply", "tool"] },
    message: { type: "string" }, tool: { type: "string" }, arguments: { type: "string" },
  }, required: ["kind", "message", "tool", "arguments"],
};

export function parseAction(text: string): Action {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error("Provider returned invalid JSON; nothing was executed."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid provider response.");
  const action = value as Record<string, unknown>;
  if (action.kind === "reply" && typeof action.message === "string" && action.message.trim()) return { kind: "reply", message: action.message };
  if (action.kind === "tool" && typeof action.tool === "string" && typeof action.arguments === "string") {
    let args: unknown;
    try { args = JSON.parse(action.arguments); } catch { throw new Error("Provider returned invalid tool arguments; nothing was executed."); }
    if (args && typeof args === "object" && !Array.isArray(args)) return { kind: "tool", tool: action.tool, arguments: args as Record<string, unknown> };
  }
  throw new Error("Provider returned an invalid action; nothing was executed.");
}
