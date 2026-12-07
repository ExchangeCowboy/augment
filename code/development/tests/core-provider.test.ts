import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Agent } from "../../app/agent.ts";
import { ConsoleUI } from "../../app/console.ts";
import { Tools } from "../../app/tools.ts";
import { runProcess } from "../../app/process.ts";
import { parseAction, codexFailure, requireChatGPTLogin } from "../../app/providers/codex.ts";
import { Sessions } from "../../app/session.ts";
import { findCodex } from "../../app/providers/codex-path.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import { codexUsage, usageSummary } from "../../app/usage.ts";
import {fixture} from './core-fixture.ts';

test("Codex prerequisite checks ChatGPT login without inference or credential diagnostics", async () => {
  const result = { stdout: "", stderr: "Logged in using ChatGPT", exitCode: 0, signal: null, timedOut: false, truncated: false };
  let calls = 0;
  await requireChatGPTLogin("fake-codex", async (executable, args, options) => {
    calls++;
    assert.equal(executable, "fake-codex");
    assert.deepEqual(args, ["login", "status"]);
    assert.equal(options.env?.OPENAI_API_KEY, undefined);
    assert.equal(options.env?.CODEX_API_KEY, undefined);
    return result;
  });
  assert.equal(calls, 1);
  for (const failure of [
    { ...result, stderr: "Logged in using API key: private-value" },
    { ...result, exitCode: 1 },
    { ...result, timedOut: true },
  ]) {
    await assert.rejects(requireChatGPTLogin("fake-codex", async () => failure), error => {
      assert.match(String(error), /Open Codex and sign in/);
      assert.doesNotMatch(String(error), /private-value/);
      return true;
    });
  }
});

test("CLI connection failures exit before transcript writes or onboarding changes", async () => {
  const f=await fixture();
  try {
    const config=join(f.root,"config/augment.toml");
    await writeFile(config,'[provider]\ntype="codex"\n[onboarding]\nfirst_run=false\n');
    await (await import("../../app/paths.ts")).initializeData(process.cwd(),f.root);
    const configBefore=await readFile(config,"utf8");
    const result=await runProcess(process.execPath,["app/cli.ts"],{cwd:process.cwd(),env:{...process.env,AUGMENT_DATA_DIR:f.root,AUGMENT_CODEX_BIN:process.execPath}});
    assert.notEqual(result.exitCode,0);
    assert.match(result.stderr,/Augment requires Codex signed in with ChatGPT/);
    assert.equal(await readFile(config,"utf8"),configBefore);
    await assert.rejects(readFile(join(f.root,"memory/mainmemory.db")),{code:"ENOENT"});
  } finally {await f.cleanup();}
});

test("Codex diagnostics expose stdout rate limits with empty stderr and tolerate truncated events", () => {
  const result = { stdout: '{"type":"error","message":"exceeded retry limit, last status: 429 Too Many Requests"}\n{"type":"turn.failed","error":{"message":"429 Too Many Requests"}}\n{"type":',
    stderr: "", exitCode: 1, signal: null, timedOut: false, truncated: true };
  const message = codexFailure(result);
  assert.match(message, /429 Too Many Requests/);
  assert.match(message, /rate limit/);
  assert.match(message, /earlier tool actions may have completed/);
  assert.doesNotMatch(message, /login status|CLI compatibility/);
});

test("Codex diagnostics preserve other causes, bound output and redact credential patterns", () => {
  const base = { stdout: "", stderr: "", exitCode: 1, signal: null, timedOut: false, truncated: false };
  assert.match(codexFailure(base), /cause is unknown/);
  const stderr = codexFailure({ ...base, stderr: 'Connection failed Bearer secret-token access_token="secret-value" sk-secretkey' });
  assert.match(stderr, /Connection failed/);
  assert.doesNotMatch(stderr, /secret-token|secret-value|sk-secretkey/);
  assert.doesNotMatch(stderr, /service reported a rate limit/);
  const stdout = codexFailure({ ...base, stdout: '{"type":"turn.failed","error":{"message":"Unsupported model"}}' });
  assert.match(stdout, /Unsupported model/);
  assert.ok(codexFailure({ ...base, stderr: "x".repeat(20000) }).length < 3000);
});

test("usage reads provider counts without estimating missing or invalid tokens", () => {
  assert.deepEqual(codexUsage({ input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 }), { input: 100, cachedInput: 60, output: 0 });
  assert.deepEqual(codexUsage(undefined), { input: null, cachedInput: null, output: null });
  assert.deepEqual(codexUsage({ input_tokens: -1, cached_input_tokens: "12", output_tokens: 1.5 }), { input: null, cachedInput: null, output: null });
  assert.deepEqual(codexUsage({ input_tokens: Number.MAX_SAFE_INTEGER + 1 }), { input: null, cachedInput: null, output: null });
});

test("per-run usage separates compaction retries, saves beside transcripts, and resets", async () => {
  const f = await fixture();
  try {
    let summaries = 0;
    const provider: Provider = { async next(input) {
      if (input.mode === "compaction") {
        summaries++;
        input.onUsage?.({ input: 200, cachedInput: 100, output: 10 });
        return { kind: "reply", message: summaries === 1 ? "" : "Earlier exchanges summarized." };
      }
      input.onUsage?.({ input: 100, cachedInput: 60, output: 20 });
      return { kind: "reply", message: "Done." };
    } };
    const history: Entry[] = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(9000) }));
    const agent = new Agent({ provider, tools: new Tools({ skills: f.skills, cwd: f.root }), personality: "Test.", history, compactAt: 16000 });
    assert.equal(await agent.run("Continue."), "Done.");
    const run = agent.runs[0];
    assert.equal(run.failed, false);
    assert.ok(run.elapsedMs >= 0);
    assert.ok(!Number.isNaN(Date.parse(run.startedAt)));
    assert.ok(summaries >= 2);
    assert.equal(run.calls.filter(call => call.mode === "compaction").length, summaries);
    assert.equal(run.calls.filter(call => call.mode === "decision").length, 1);
    assert.ok(run.calls.every(call => call.elapsedMs >= 0 && !call.failed));
    const summary = usageSummary(agent.runs);
    assert.ok(summary.includes("input 100, cached 60, uncached 40, output 20"));
    assert.ok(summary.includes(`Compaction: ${summaries} calls`));
    assert.ok(summary.includes("included in input totals"));
    const sessions = new Sessions(join(f.root, "history"));
    await sessions.save("usage-test", agent.history, agent.runs);
    assert.deepEqual(await sessions.load("usage-test"), agent.history);
    const saved = JSON.parse(await readFile(join(f.root, "history", "usage-test.usage.json"), "utf8"));
    assert.equal(saved.cachedInputIncludedInInput, true);
    assert.deepEqual(saved.runs, agent.runs);
    agent.resetConversation();
    assert.deepEqual(agent.runs, []);
    assert.equal(usageSummary(agent.runs), "No runs yet.");
  } finally { await f.cleanup(); }
});

test("usage retains failed calls and keeps incomplete totals unknown", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const provider: Provider = { async next(input) {
      calls++;
      if (calls === 1) {
        input.onUsage?.({ input: 100, cachedInput: null, output: 0 });
        return { kind: "tool", tool: "load-skill", arguments: { name: "fixture-command-runner" } };
      }
      throw new Error("Fake provider failed.");
    } };
    const agent = new Agent({ provider, tools: new Tools({ skills: f.skills, cwd: f.root }), personality: "Test." });
    await assert.rejects(agent.run("Go."), /Fake provider failed/);
    assert.equal(agent.runs[0].failed, true);
    assert.equal(agent.runs[0].calls.length, 2);
    assert.equal(agent.runs[0].calls[0].output, 0);
    assert.equal(agent.runs[0].calls[1].input, null);
    assert.equal(agent.runs[0].calls[1].failed, true);
    assert.ok(usageSummary(agent.runs).includes("input unknown, cached unknown, uncached unknown, output unknown"));
    agent.provider = { async next() { return { kind: "reply", message: "Recovered." }; } };
    await agent.run("Retry.");
    assert.equal(agent.runs.length, 2);
    assert.equal(agent.runs[1].calls.length, 1);
    assert.equal(agent.runs[1].failed, false);
    assert.ok(usageSummary(agent.runs).includes("Compaction: 0 calls"));
    const original = process.stdout.write;
    let output = "";
    const ui = new ConsoleUI(false);
    process.stdout.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof process.stdout.write;
    try { ui.usage(agent.runs); ui.help(); } finally { process.stdout.write = original; ui.stop(); }
    assert.ok(output.includes("Latest run:"));
    assert.ok(output.includes("/usage"));
    assert.equal(calls, 2);
  } finally { await f.cleanup(); }
});

test("Codex desktop executable is discovered when it is absent from PATH", async () => {
  const f = await fixture();
  try {
    const older = join(f.root, "OpenAI", "Codex", "bin", "older", "codex.exe");
    const newer = join(f.root, "OpenAI", "Codex", "bin", "newer", "codex.exe");
    await mkdir(join(older, ".."), { recursive: true });
    await mkdir(join(newer, ".."), { recursive: true });
    await writeFile(older, "fixture");
    await writeFile(newer, "fixture");
    await utimes(older, 1000, 1000);
    await utimes(newer, 2000, 2000);
    assert.equal(findCodex({ env: { PATH: "", LOCALAPPDATA: f.root }, platform: "win32", bundled: false }), newer);
    assert.equal(findCodex({ env: { AUGMENT_CODEX_BIN: older }, platform: "win32", bundled: false }), older);
  } finally { await f.cleanup(); }
});

test("native Codex on PATH takes precedence over desktop discovery", async () => {
  const f = await fixture();
  try {
    const executable = join(f.root, "codex.exe");
    await writeFile(executable, "fixture");
    assert.equal(findCodex({ env: { Path: f.root }, platform: "win32", bundled: false }), executable);
  } finally { await f.cleanup(); }
});

test("missing Codex and invalid overrides return setup instructions", () => {
  assert.throws(() => findCodex({ env: { PATH: "" }, platform: "win32", bundled: false }), /Codex executable not found/);
  assert.throws(() => findCodex({ env: { AUGMENT_CODEX_BIN: "missing-executable" }, platform: "win32", bundled: false }), /full path/);
});

test("malformed model actions cannot become executable requests", () => {
  assert.throws(() => parseAction('{"kind":"tool","tool":"run-command","arguments":"[]"}'));
  assert.throws(() => parseAction("not JSON"));
  assert.deepEqual(parseAction('{"kind":"reply","message":"Hello"}'), { kind: "reply", message: "Hello" });
  assert.deepEqual(parseAction('{"kind":"tool","tool":"load-skill","arguments":"{\\"name\\":\\"fixture-command-runner\\"}"}'), {
    kind: "tool", tool: "load-skill", arguments: { name: "fixture-command-runner" },
  });
});
