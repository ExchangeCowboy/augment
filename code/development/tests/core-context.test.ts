import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { Agent } from "../../app/agent.ts";
import { Tools } from "../../app/tools.ts";
import { Sessions } from "../../app/session.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import { CONTEXT_LIMIT, WorkingContext, contextSize } from "../../app/context.ts";
import { loadGuidance, loadHarness, renderHarness } from "../../app/harness.ts";
import {fixture,print} from './core-fixture.ts';

function bulkyHistory(): Entry[] {
  return [{ role: "user", content: "Implement the feature; preserve unrelated changes." },
    ...Array.from({ length: 8 }, (_, i): Entry => ({ role: "tool", content: JSON.stringify({ name: "run-command", ok: i !== 3, data: { stdout: `File section ${i}: ` + "x".repeat(16000), exitCode: i === 3 ? 1 : 0 } }) })),
    { role: "assistant", content: JSON.stringify({ kind: "tool", tool: "missing", arguments: {} }) },
    { role: "tool", content: JSON.stringify({ name: "missing", ok: false, error: "Keep this final evidence." }) }];
}

test("default context keeps inputs beyond the old guard and compacts only above 400k", async () => {
  const context = new WorkingContext();
  assert.equal(CONTEXT_LIMIT, 500000);
  const history: Entry[] = [
    { role: "user", content: "Continue the requested feature." },
    ...Array.from({ length: 20 }, (): Entry => ({ role: "tool", content: "x".repeat(16000) })),
  ];
  let requests = 0;
  const provider: Provider = { async next(input) {
    requests++;
    assert.equal(input.mode, "compaction");
    return { kind: "reply", message: "Requested feature remains in progress; inspected source is summarized." };
  } };
  const unchanged = await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [history[0]], () => assert.fail("Premature compaction"));
  assert.ok(contextSize({ instructions: "Test.", history: unchanged, tools: [] }) > 128000);
  assert.deepEqual(unchanged, history);
  assert.equal(requests, 0);
  history.push(...Array.from({ length: 8 }, (): Entry => ({ role: "tool", content: "y".repeat(16000) })));
  const compacted = await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [history[0]], () => {});
  assert.ok(requests > 0);
  assert.ok(contextSize({ instructions: "Test.", history: compacted, tools: [] }) < 400000);
  assert.equal(compacted.at(-1), history.at(-1));
});

test("compaction uses bounded tool-free requests, retains recent evidence, and leaves the transcript intact", async () => {
  const history = bulkyHistory();
  const original = JSON.stringify(history);
  const guidance = await loadGuidance("app/prompts/runtime/compacted.md");
  const context = new WorkingContext(80_000, 0, guidance);
  const phases: string[] = [];
  let requests = 0;
  const provider: Provider = { async next(input) {
    assert.equal(input.mode, "compaction");
    assert.deepEqual(input.tools, []);
    assert.ok(contextSize(input) <= CONTEXT_LIMIT);
    if (requests++) assert.match(input.history[0].content, /context_summary/);
    return { kind: "reply", message: "Feature requested. Sections inspected; one command failed. Work remains." };
  } };
  const view = await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [history[0]], phase => phases.push(phase));
  assert.ok(requests > 1);
  assert.deepEqual(phases, ["started", "completed"]);
  assert.ok(JSON.stringify(view).length < 40000);
  assert.ok(view.includes(history[0]));
  assert.equal(view.at(-1), history.at(-1));
  assert.equal(view.at(-2), history.at(-2));
  assert.equal(JSON.stringify(history), original);
  assert.equal(JSON.parse(view[0].content).guidance, guidance);
  const again = await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [history[0]], () => assert.fail("Unexpected re-compaction"));
  assert.deepEqual(again, view);
  context.reset();
  const fresh: Entry[] = [{ role: "user", content: "Fresh task" }];
  assert.deepEqual(await context.prepare(provider, { instructions: "Test.", history: fresh, tools: [] }, [], () => assert.fail("Unexpected compaction")), fresh);
});

test("failed and invalid summary requests preserve previous context without executing tools", async () => {
  for (const response of ["throw", "tool", "empty", "oversize"] as const) {
    const context = new WorkingContext(80_000);
    const history = bulkyHistory();
    const original = JSON.stringify(history);
    const provider: Provider = { async next() {
      if (response === "throw") throw new Error("Provider unavailable.");
      if (response === "tool") return { kind: "tool", tool: "run-command", arguments: { command: "never execute" } };
      return { kind: "reply", message: response === "empty" ? " " : "x".repeat(8001) };
    } };
    await assert.rejects(context.prepare(provider, { instructions: "Test.", history, tools: [] }, [], () => {}));
    assert.equal(context.through, 0);
    assert.equal(context.summary, "");
    assert.equal(JSON.stringify(history), original);
  }
});

test("an invalid summary gets one bounded correction attempt with explicit diagnostic feedback", async () => {
  for (const invalid of ["oversize", "tool", "empty"] as const) {
    const context = new WorkingContext(80_000);
    const history = bulkyHistory();
    const phases: string[] = [];
    let calls = 0;
    const provider: Provider = { async next(input) {
      assert.deepEqual(input.tools, []);
      assert.equal(input.mode, "compaction");
      if (++calls === 1) {
        if (invalid === "tool") return { kind: "tool", tool: "run-command", arguments: { command: "never execute" } };
        return { kind: "reply", message: invalid === "empty" ? " " : "x".repeat(8001) };
      }
      if (calls === 2) assert.match(input.instructions, /Summary validation feedback:.*target_characters.*2000/);
      return { kind: "reply", message: "Task and progress retained; continue unfinished work." };
    } };
    const view = await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [], phase => phases.push(phase));
    assert.ok(view.length < history.length);
    assert.deepEqual(phases, ["started", "retrying", "completed"]);
  }
});

test("repeated invalid summaries stop after two attempts with the specific cause", async () => {
  const context = new WorkingContext(80_000);
  let calls = 0;
  const provider: Provider = { async next() { calls++; return { kind: "reply", message: "x".repeat(9000) }; } };
  await assert.rejects(context.prepare(provider, { instructions: "Test.", history: bulkyHistory(), tools: [] }, [], () => {}), /after two summary attempts: reply contained 9000 characters; maximum is 8000/);
  assert.equal(calls, 2);
  assert.equal(context.through, 0);
});

test("repeated compaction carries the checkpoint forward and a failed later batch does not replace it", async () => {
  const context = new WorkingContext(80_000);
  const history = bulkyHistory();
  const provider: Provider = { async next() { return { kind: "reply", message: "Prior work and its verification preserved." }; } };
  await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [], () => {});
  const previous = { through: context.through, summary: context.summary };
  history.push(...bulkyHistory());
  let requests = 0;
  const failing: Provider = { async next(input) {
    assert.match(input.history[0].content, /context_summary/);
    if (++requests === 2) throw new Error("Second batch failed.");
    return { kind: "reply", message: "Candidate checkpoint, not committed yet." };
  } };
  await assert.rejects(context.prepare(failing, { instructions: "Test.", history, tools: [] }, [], () => {}), /Second batch failed/);
  assert.deepEqual({ through: context.through, summary: context.summary }, previous);
  const view = await context.prepare(provider, { instructions: "Test.", history, tools: [] }, [], () => {});
  assert.ok(context.through > previous.through);
  assert.equal(view.at(-1), history.at(-1));
});

test("an oversized current request fails visibly rather than being silently shortened", async () => {
  const context = new WorkingContext();
  const request: Entry = { role: "user", content: "x".repeat(CONTEXT_LIMIT) };
  const provider: Provider = { async next() { assert.fail("An oversized retained request must not reach the provider."); } };
  await assert.rejects(context.prepare(provider, { instructions: "Test.", history: [request], tools: [] }, [request], () => {}), /shorten the input/);
  assert.equal(request.content.length, CONTEXT_LIMIT);
  assert.equal(context.through, 0);
});

test("agent continues after compaction, pins current-turn skill delivery, preserves transcript, and resets cleanly", async () => {
  const f = await fixture();
  try {
    const history: Entry[] = [{ role: "user", content: "Current task: inspect, then run a harmless command." }];
    const events: Event[] = [];
    let ordinary = 0, summaries = 0, commands = 0;
    const tools = new Tools({ skills: f.skills, cwd: f.root, requiredCommandSkill: "fixture-command-runner" });
    const execute = tools.execute.bind(tools);
    tools.execute = async (name, args) => {
      if (name === "bulky-evidence") return { ok: true, data: { stdout: "z".repeat(16000) } };
      if (name === "run-command") commands++;
      return execute(name, args);
    };
    const provider: Provider = { async next(input) {
      if (input.mode === "compaction") {
        summaries++;
        assert.deepEqual(input.tools, []);
        return { kind: "reply", message: "Current task: inspect then run a harmless command. Evidence inspected. No command executed yet." };
      }
      ordinary++;
      if (ordinary === 1) return { kind: "tool", tool: "load-skill", arguments: { name: "fixture-command-runner" } };
      if (ordinary === 2) return { kind:"tool", tool:"load-skill", arguments:{name:"command-runner-use"} };
      if (ordinary <= 10) return { kind: "tool", tool: "bulky-evidence", arguments: {} };
      if (ordinary === 11) {
        assert.ok(summaries > 0);
        assert.ok(input.history.some(entry => entry.role === "user" && entry.content === "Develop."));
        assert.ok(input.history.some(entry => entry.role === "tool" && entry.content.includes('"name":"load-skill"')));
        return { kind: "tool", tool: "run-command", arguments: { command: print } };
      }
      assert.equal(JSON.parse(input.history.at(-1)!.content).ok, true);
      return { kind: "reply", message: "Finished." };
    } };
    const agent = new Agent({ provider, tools, personality: "Test.", history, maxSteps: 11, compactAt: 80_000, onEvent: event => events.push(event) });
    assert.equal(await agent.run("Develop."), "Finished.");
    assert.equal(commands, 1);
    assert.equal(agent.history.filter(entry => entry.role === "tool").length, 11);
    assert.ok(JSON.stringify(agent.history).length > 128000);
    assert.ok(events.some(event => event.type === "context_compaction" && event.phase === "completed"));
    const sessions = new Sessions(join(f.root, "history"));
    await sessions.save("test", agent.history);
    assert.deepEqual(await sessions.load("test"), agent.history);
    agent.resetConversation();
    assert.deepEqual(agent.history, []);
    assert.equal(agent.context.summary, "");
    assert.equal(agent.context.through, 0);
    assert.equal(tools.loaded.size, 0);
  } finally { await f.cleanup(); }
});
