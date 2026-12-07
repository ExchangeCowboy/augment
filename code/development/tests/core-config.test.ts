import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Tools } from "../../app/tools.ts";
import { loadConfig, parseConfig, TOOL_NAMES } from "../../app/config.ts";
import {fixture} from './core-fixture.ts';

test("missing config and omitted tool settings leave all tools enabled", async () => {
  const f = await fixture();
  try {
    const config = await loadConfig(join(f.root, "absent.json"));
    const tools = new Tools({ skills: f.skills, cwd: f.root, settings: config.tools });
    assert.equal(tools.specs().length, new Tools({skills:f.skills,cwd:f.root}).specs().length);
    assert.deepEqual(parseConfig({}), { skill_learning:{foreground:true,background:true}, access:{level:3,paths:"",exclude:""}, webui: true, tools: {}, provider: {} });
    assert.deepEqual(parseConfig({ tools: { run_command: false } }), { skill_learning:{foreground:true,background:true}, access:{level:3,paths:"",exclude:""}, webui: true, tools: { run_command: false }, provider: {} });
    assert.deepEqual(parseConfig({ tools: { save_skill: true } }), { skill_learning:{foreground:true,background:true}, access:{level:3,paths:"",exclude:""}, webui: true, tools: { save_skill: true }, provider: {} });
  } finally { await f.cleanup(); }
});

test("provider model loads alongside tool switches and invalid provider values are rejected", async () => {
  const f = await fixture();
  try {
    const file = join(f.root, "augment.config.json");
    await writeFile(file, JSON.stringify({ tools: { save_skill: false }, provider: { model: "gpt-6.1-sol" } }));
    assert.deepEqual(await loadConfig(file), { skill_learning:{foreground:true,background:true}, access:{level:3,paths:"",exclude:""}, webui: true, tools: { save_skill: false }, provider: { model: "gpt-6.1-sol" } });
    assert.deepEqual(parseConfig({ provider: {} }), { skill_learning:{foreground:true,background:true}, access:{level:3,paths:"",exclude:""}, webui: true, tools: {}, provider: {} });
    for (const provider of [null, [], "model", { model: null }, { model: 7 }, { model: "   " }, { modle: "typo" }]) {
      assert.throws(() => parseConfig({ provider }));
    }
  } finally { await f.cleanup(); }
});

test("config loads disabled tools and rejects malformed or misspelled settings", async () => {
  const f = await fixture();
  try {
    const file = join(f.root, "augment.config.json");
    await writeFile(file, '\uFEFF{"tools":{"run-command":false}}');
    assert.equal((await loadConfig(file)).tools["run-command"], false);
    for (const value of [null, [], { tools: null }, { tools: [] }, { tools: { run_command: "false" } }, { tools: { run_commmand: false } }, { unknown: {} }]) {
      assert.throws(() => parseConfig(value));
    }
    await writeFile(file, "not json");
    await assert.rejects(loadConfig(file), /Invalid configuration/);
  } finally { await f.cleanup(); }
});

test("commented TOML loads tool switches and model, with legacy settings preserved", async () => {
  const f = await fixture();
  try {
    const file = join(f.root, "augment.config.toml");
    const legacy = join(f.root, "augment.config.json");
    await writeFile(legacy, JSON.stringify({ tools: { run_command: false }, provider: { model: "legacy-model" } }));
    assert.equal((await loadConfig(file)).tools.run_command, false);
    assert.equal((await loadConfig(file)).provider.model, "legacy-model");
    await writeFile(file, '\uFEFF# Settings\n[tools]\nrun_command = false # keep this disabled\n[provider]\nmodel = "gpt-6.1-sol"\n');
    assert.deepEqual(await loadConfig(file), { skill_learning:{foreground:true,background:true}, access:{level:3,paths:"",exclude:""}, webui: true, tools: { run_command: false }, provider: { model: "gpt-6.1-sol" } });
    await writeFile(file, '[tools]\nrun_command = "false"');
    await assert.rejects(loadConfig(file), /must be true or false/);
    await writeFile(file, '[provider]\nmodel = "first"\nmodel = "second"');
    await assert.rejects(loadConfig(file), /Invalid configuration/);
    await writeFile(file, '[tools]\nrun_command =');
    await assert.rejects(loadConfig(file), /Invalid configuration/);
  } finally { await f.cleanup(); }
});

test("decision settings validate and default to 100", () => {
  assert.deepEqual(parseConfig({ agent: {} }).agent, { max_decisions: 100 });
  assert.deepEqual(parseConfig({ agent: { max_decisions: 25 } }).agent, { max_decisions: 25 });
  for (const agent of [null, [], { max_decisions: 0 }, { max_decisions: -1 }, { max_decisions: 1.5 }, { max_decisions: "100" }, { max_decisions: Infinity }, { max_decisions: Number.MAX_SAFE_INTEGER + 1 }, { other: 100 }]) {
    assert.throws(() => parseConfig({ agent }));
  }
});

test("context settings validate compaction thresholds", () => {
  assert.deepEqual(parseConfig({ context: {} }).context, { compact_at_characters: 400000 });
  assert.deepEqual(parseConfig({ context: { compact_at_characters: 60000 } }).context, { compact_at_characters: 60000 });
  assert.deepEqual(parseConfig({ context: { compact_at_characters: 450000 } }).context, { compact_at_characters: 450000 });
  for (const context of [null, [], { other: true }, { compact_at_characters: 15999 }, { compact_at_characters: 450001 }, { compact_at_characters: "400000" }, { compact_at_characters: 20000.5 }]) {
    assert.throws(() => parseConfig({ context }));
  }
});
