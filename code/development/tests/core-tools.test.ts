import {writeSkill} from "./skill-fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Agent } from "../../app/agent.ts";
import { Tools } from "../../app/tools.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import {fixture,print} from './core-fixture.ts';

test("direct command use requires a real current usage load before shell dispatch", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("load-skill", {name:"command-runner-use"})).ok,true);
    const result = await tools.execute("run-command", { command: print });
    assert.equal(result.ok, true,result.error);
    assert.match((result.data as { stdout: string }).stdout, /augment-test-ok/);
    assert.ok(tools.loaded.has("command-runner-use"));
  } finally { await f.cleanup(); }
});

test("a magic prefix or remembered claim cannot bypass the skill prerequisite", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root, requiredCommandSkill: "fixture-command-runner" });
    assert.equal((await tools.execute("load-skill", {name:"command-runner-use"})).ok,true);
    const blocked = await tools.execute("run-command", { command: `ggg ${print}` });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error!, /load-skill/);
    assert.equal((await tools.execute("load-skill", { name: "fixture-command-runner" })).ok, true);
    const allowed=await tools.execute("run-command", { command: print });assert.equal(allowed.ok,true,allowed.error);
    tools.beginTurn();
    assert.equal((await tools.execute("run-command", { command: print })).ok, false);
  } finally { await f.cleanup(); }
});

test("ordinary file edits invalidate a loaded skill version without automatic backups", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root, requiredCommandSkill: "fixture-command-runner" });
    assert.equal((await tools.execute("load-skill", {name:"command-runner-use"})).ok,true);
    const before = await f.skills.load("fixture-command-runner");
    await tools.execute("load-skill", { name: before.name });
    await writeSkill(f.skills,before.name, before.description, "Updated instructions.");
    assert.equal((await tools.execute("run-command", { command: print })).ok, false);
    await assert.rejects(readFile(join(f.root, "revisions", `${before.name}-${before.hash}.md`)), /ENOENT/);
  } finally { await f.cleanup(); }
});

test("disabled tools are hidden and blocked, while other tools remain available", async () => {
  const f = await fixture();
  try {
    const names=new Tools({skills:f.skills,cwd:f.root}).specs().map(s=>s.name);
    for (const name of names) {
      const tools = new Tools({ skills: f.skills, cwd: f.root, settings: { [name]: false } });
      assert.equal(tools.specs().some(tool => tool.name === name), false);
      assert.equal(tools.specs().length, names.length - 1);
      const blocked = await tools.execute(name, {});
      assert.equal(blocked.ok, false);
      assert.match(blocked.error!, /disabled by configuration/);
    }
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("load-skill", { name: "fixture-command-runner", bypass: "yes" })).ok, false);
    assert.equal((await tools.execute("invented_tool", {})).ok, false);
  } finally { await f.cleanup(); }
});

test("skill names cannot escape the library and catalogs omit full instructions", async () => {
  const f = await fixture();
  try {
    await assert.rejects(writeSkill(f.skills,"../escape", "Test", "Test"));
    await assert.rejects(f.skills.load("../escape"));
    const catalog = await f.skills.catalog();
    assert.ok(catalog.some(s=>s.name==="fixture-command-runner"&&s.description==="Shell result interpretation."));
  } finally { await f.cleanup(); }
});

test("agent returns failed tool evidence to the model without adding its own steps", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    let calls = 0;
    const events: Event[] = [];
    const provider: Provider = { async next(input) {
      calls++;
      if (calls === 1) return {kind:"tool",tool:"load-skill",arguments:{name:"command-runner-use"}};
      if (calls === 2) return { kind: "tool", tool: "run-command", arguments: { command: "exit 7", goal: "check failure reporting" } };
      const last = JSON.parse(input.history.at(-1)!.content);
      assert.equal(last.ok, false);
      assert.equal(last.data.exitCode, 7);
      return { kind: "reply", message: "The command failed with exit code 7." };
    } };
    const agent = new Agent({ personality: "Test behavior instructions.", provider, tools, onEvent: event => events.push(event) });
    assert.equal(await agent.run("Run the test command."), "The command failed with exit code 7.");
    assert.deepEqual(events.flatMap(event => "name" in event && event.name === "run-command" ? [event.goal] : []), ["check failure reporting", "check failure reporting"]);
    assert.equal(calls, 3);
    assert.equal(agent.history.filter(entry => entry.role === "tool").length, 2);
    assert.equal(tools.loaded.has("command-runner-use"), true);
  } finally { await f.cleanup(); }
});

test("command goals validate without changing legacy command execution", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("load-skill", {name:"command-runner-use"})).ok,true);
    for (const goal of ["", "   ", 42, null]) {
      assert.equal((await tools.execute("run-command", { command: "exit 0", goal })).ok, false);
    }
    assert.equal((await tools.execute("run-command", { command: "exit 0", goal: "check runner", extra: true })).ok, false);
    assert.equal((await tools.execute("run-command", { command: "exit 0", goal: "check runner" })).ok, true);
    assert.equal((await tools.execute("run-command", { command: "exit 0" })).ok, true);
  } finally { await f.cleanup(); }
});

test("commands accept selected timeouts, reject invalid values and report real timeouts", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("load-skill", {name:"command-runner-use"})).ok,true);
    for (const timeout_ms of [0, -1, 1.5, 2147483648, "1000", null, NaN, Infinity]) {
      const result = await tools.execute("run-command", { command: "exit 0", timeout_ms });
      assert.equal(result.ok, false); assert.match(result.error!, /timeout_ms/);
    }
    const command = process.platform === "win32" ? "Start-Sleep -Milliseconds 400" : "sleep 0.4";
    const short = await tools.execute("run-command", { command, timeout_ms: 50 });
    assert.equal(short.ok, false);
    assert.equal((short.data as {timedOut:boolean}).timedOut, true);
    const long = await tools.execute("run-command", { command, goal: "Wait briefly", timeout_ms: 5000 });
    assert.equal(long.ok, true);
    assert.equal((long.data as {timeout_ms:number}).timeout_ms, 5000);
    const legacy = await tools.execute("run-command", {command: "exit 0"});
    assert.equal(legacy.ok, true);
    assert.equal((legacy.data as {timeout_ms:number}).timeout_ms, 30000);
  } finally { await f.cleanup(); }
});
