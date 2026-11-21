import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { loadHarness, renderHarness } from "../../app/harness.ts";

// Prompt-delivery regressions, not proof that a live model always follows the rules.
test("core communication rules reach model requests even with a custom identity", async () => {
  const harness = await loadHarness("app/prompts/harness.md");
  for (const instructions of ["Custom personality.", "Formal shipboard personality."]) {
    const prompt = renderHarness(harness, { instructions, tools: [], history: [] });
    for (const rule of [
      "Use ordinary, conversational English",
      "Avoid unnatural wording",
      "Use words and sentence order people would use in conversation",
      'Say "fix", not "local correction"',
      "Report the outcome, not the work log",
      "Do not list things you did not do",
      "Do not repeat an unchanged result",
      "Include a limitation only when it affects",
      "do not stop at acknowledging the problem",
      "I reset the password.",
    ]) assert.ok(prompt.includes(rule), `Missing core rule: ${rule}`);
    assert.ok(prompt.includes(instructions));
  }
});

test("default identity and voice frontend teach the same communication behavior", async () => {
  for (const file of ["identity/augment.md", "app/avatar/live-voice.md"]) {
    const text = await readFile(file, "utf8");
    assert.match(text, /ordinary, conversational English/);
    assert.match(text, /Avoid unnatural wording/);
    assert.match(text, /Say "fix", not "local correction"/);
    assert.match(text, /outcome, not the work log/);
    assert.match(text, /I reset the password\./);
    assert.match(text, /unchanged result/);
  }
});
