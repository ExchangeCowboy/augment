import { ConsoleUI } from "./console.ts";
import type { Event } from "./types.ts";

/** Private child-process protocol, never a listening network service. */
export class AvatarUI extends ConsoleUI {
  constructor() { super(false); }
  send(type: string, data: object = {}): void { process.stdout.write(JSON.stringify({ type, ...data }) + "\n"); }
  override begin(): void { this.send("busy"); }
  override stop(): void {}
  override reply(text: string): void { this.send("reply", { text }); }
  override notice(text: string): void { this.send("notice", { text }); }
  override error(error: unknown): void { this.send("error", { text: error instanceof Error ? error.message : String(error) }); }
  override event(event: Event): void {
    if (event.type === "reply_preview") this.send("preview", { text: event.text });
    else if (event.type === "tool_requested") this.send("activity", { text: event.goal ?? event.name });
    else if (event.type === "tool_result") this.send("activity", { text: `${event.name}: ${event.result?.ok ? "done" : "failed"}` });
  }
  override enableDock(): void {}
  override banner(): void {}
}

export function avatarMessage(line: string): string {
  if (line.length > 65536) throw new Error("Message is too long.");
  const value: unknown = JSON.parse(line);
  if (!value || typeof value !== "object" || !("text" in value) || typeof value.text !== "string" || !value.text.trim()) {
    throw new Error("Expected a nonempty text message.");
  }
  return value.text.trim();
}
