import assert from "node:assert/strict";
import { test } from "node:test";
import { envelope, a2aFixture } from "./a2a-fixture.ts";
import { ToolRegistry } from "../../app/tool-registry.ts";
import { TOOL_NAMES, parseConfig } from "../../app/config.ts";

test("A2A registered dispatcher participates in legacy tool switches", () => {
  assert.equal(TOOL_NAMES.includes("a2a"), true);
  assert.equal(parseConfig({ tools: { a2a: false } }).tools.a2a, false);
});
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

test("A2A foundation without manifest is inert, unadvertised and never imported", () => {
  const f = a2aFixture();
  try {
    const tools = join(f.roots[0], "tools"); const config = join(f.roots[0], "config");
    mkdirSync(join(tools, "a2a"), { recursive: true });
    writeFileSync(join(tools, "a2a/events.ts"), 'throw new Error("Foundation was imported");');
    const registry = new ToolRegistry(tools, config);
    assert.deepEqual(registry.names(), []); assert.deepEqual(registry.specs(), []);
    assert.equal(existsSync(join(config, "a2a.toml")), false);
    writeFileSync(join(tools, "a2a/tool.json"), "{}");
    assert.throws(() => new ToolRegistry(tools, config), /Invalid tool metadata/);
  } finally { f.cleanup(); }
});

// Dynamic import lets every missing-contract assertion report independently in RED.
const modulePath = "../../mods/a2a/tools/a2a/events.ts";
const authority = { authenticatedPeerId: "Trip", localAgentId: "Augment", route: "direct" as const };
for (const [name, change] of Object.entries({
  "recipient prefix mismatch": { text: "@FixtureAgent No." }, "forged sender": { sender_agent_id: "FixtureAgent" },
  "forged origin": { origin_agent_id: "FixtureAgent" }, "newline": { text: "@Augment a\nb" },
  "terminal escape": { text: "@Augment \x1b[31m" }, "C1 control": { text: "@Augment \u009b31m" },
  "bidi control": { text: "@Augment \u202eevil" }, "line separator": { text: "@Augment a\u2028b" },
  "too long": { text: "@Augment " + "😀".repeat(232) }, "traversal ID": { task_id: "../secret" },
  "invalid name": { recipient_agent_id: "../../x" }, "unsafe sequence": { origin_sequence: 1.5 },
  "invalid timestamp": { occurred_at: "yesterday" }, "unknown property": { observation: false },
  "invalid boolean": { response_required: "true" }, "invalid version": { version: 2 },
  "lone surrogate": { text: "@Augment \ud800" }, "prefix boundary": { text: "@Augment2 No." },
})) test(`A2A rejects ${name}`, async () => {
  const { validateEvent } = await import(modulePath);
  assert.throws(() => validateEvent(envelope(change), authority));
});
test("A2A accepts 240 Unicode code points without truncation", async () => {
  const { validateEvent } = await import(modulePath);
  const input = envelope({ text: "@Augment " + "😀".repeat(231) });
  assert.deepEqual(validateEvent(input, authority), input);
});
for (const kind of ["receipt", "progress", "result", "answer", "notice"]) {
  test(`A2A ${kind} cannot request response`, async () => {
    const { validateEvent } = await import(modulePath);
    assert.throws(() => validateEvent(envelope({ kind }), authority));
  });
}
test("A2A observation, nonrecipient and acknowledgements activate zero models/tools", async () => {
  const { shouldEnqueue, shouldReceipt, validateEvent } = await import(modulePath);
  const f = a2aFixture();
  try {
    for (const [event, auth] of [
      [envelope(), { ...authority, route: "observation" }],
      [envelope({ recipient_agent_id: "FixtureAgent", text: "@FixtureAgent Inspect." }), authority],
      [envelope({ kind: "receipt", response_required: false }), authority],
      [envelope({ kind: "answer", response_required: false }), authority],
    ] as const) {
      const value = validateEvent(event, auth);
      if (shouldEnqueue(value, auth)) { await f.provider.next(); f.handler(); }
      assert.equal(shouldReceipt(value, auth), false);
    }
    assert.deepEqual(f.counts(), { modelCalls: 0, toolCalls: 0 });
    const value = validateEvent(envelope(), authority);
    assert.equal(shouldEnqueue(value, authority), true);
    assert.equal(shouldReceipt(value, authority), true);
    assert.throws(() => validateEvent(envelope({ route: "direct" }), { ...authority, route: "observation" }));
  } finally { f.cleanup(); }
});
