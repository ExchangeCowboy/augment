import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function envelope(overrides: Record<string, unknown> = {}) {
  return { version: 1, channel_id: "test-channel", message_id: "msg-1", origin_agent_id: "Trip",
    origin_sequence: 1, sender_agent_id: "Trip", recipient_agent_id: "Augment",
    conversation_id: "ctx-1", kind: "request", response_required: true,
    text: "@Augment Inspect harmless fixture.", occurred_at: "2026-11-17T07:00:00.000Z", ...overrides };
}
export function a2aFixture() {
  const roots = [mkdtempSync(join(tmpdir(), "augment-a2a-one-")), mkdtempSync(join(tmpdir(), "augment-a2a-two-"))];
  let modelCalls = 0, toolCalls = 0;
  return { roots, provider: { async next() { modelCalls++; return { kind: "reply", message: "Fixture complete." }; } },
    handler() { toolCalls++; return "harmless fixture result"; }, counts: () => ({ modelCalls, toolCalls }),
    cleanup() { for (const root of roots) rmSync(root, { recursive: true, force: true }); } };
}
