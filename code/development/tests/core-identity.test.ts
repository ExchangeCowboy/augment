import {writeSkill} from "./skill-fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Agent } from "../../app/agent.ts";
import { Tools } from "../../app/tools.ts";
import { Sessions } from "../../app/session.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import { loadConfig, parseConfig, TOOL_NAMES } from "../../app/config.ts";
import { loadPersonality } from "../../app/personality.ts";
import { loadGuidance, loadHarness, renderHarness } from "../../app/harness.ts";
import { updateSoul } from "../../mods/update-soul/tools/update-soul/update-soul.ts";
import { updateUserProfile as updateMemory } from "../../mods/update-user/profile.ts";
import {fixture} from './core-fixture.ts';

test("user profile writes enforce Unicode budget, preserve rejected drafts, and allow clearing", async () => {
  const f = await fixture();
  try {
    const directory = join(f.root, "identity");
    await mkdir(directory, { recursive: true });
    const file = join(directory, "user.md");
    const draft = "😀".repeat(3998);
    assert.deepEqual(await updateMemory(file, draft), { saved: true, characters: 3999 });
    const before = await readFile(file, "utf8");
    assert.equal((await updateMemory(file, draft)).saved, false);
    await assert.rejects(updateMemory(file, "😀".repeat(3999)), /4,000/);
    await assert.rejects(updateMemory(file, "   "), /nonempty/);
    assert.equal(await readFile(file, "utf8"), before);
    assert.deepEqual(await readdir(directory), ["user.md"]);
    await updateMemory(file, "# Memory\r\n\r\n- Prefer metric units.\r\n");
    assert.equal(await readFile(file, "utf8"), "# Memory\n\n- Prefer metric units.\n");
    await updateMemory(file, "# Memory");
    assert.equal(await readFile(file, "utf8"), "# Memory\n");
    await writeFile(file, "x".repeat(4000));
    await assert.rejects(loadPersonality(directory), /4,000/);
    await assert.rejects(updateMemory(join(f.root, "missing", "user.md"), "# Memory"));
  } finally { await f.cleanup(); }
});

test("fresh personality excludes conversation notebook and new sessions start empty",async()=>{
 const f=await fixture();try{const identity=join(f.root,'identity');await mkdir(identity,{recursive:true});await writeFile(join(identity,'soul.md'),'# Soul\nCharacter.');await mkdir(join(f.root,'memory'),{recursive:true});await writeFile(join(f.root,'memory','memory.md'),'obsolete notebook');assert.doesNotMatch(await loadPersonality(identity),/obsolete notebook/);const tools=new Tools({skills:f.skills,cwd:f.root});const sessions=new Sessions(join(f.root,'app','metrics'),await tools.sessionPersistence());const fresh=await sessions.start('fresh');assert.deepEqual(fresh.history,[]);}finally{await f.cleanup();}
});

test("first-run settings accept booleans and reject ambiguous values", () => {
  for (const first_run of [true, false]) assert.equal(parseConfig({ onboarding: { first_run } }).onboarding?.first_run, first_run);
  for (const onboarding of [null, {}, { first_run: 1 }, { first_run: "false" }, { firstrun: true }, { first_run: true, other: false }]) {
    assert.throws(() => parseConfig({ onboarding }));
  }
});

test("situational references stay out of normal requests and load through the skill dispatcher", async () => {
  const f = await fixture();
  try {
  await cp("skills",f.skills.root,{recursive:true});
  const skills=f.skills;
  const tools = new Tools({ skills, cwd: f.root });
  const catalog = await skills.catalog();
  const harness = await loadHarness("app/prompts/harness.md");
  const prompt = renderHarness(harness, { instructions: JSON.stringify(catalog), tools: tools.specs(), history: [] });
  for (const [name, detail] of [["web-research", "same URL with offset set to next_offset"], ["remember-use", "Undreamed conversations"], ["reading-output", "Command stdout and stderr retain only their initial prefixes"], ["command-runner-use", "For every run-command request"]]) {
    assert.match(prompt, new RegExp(name));
    assert.ok(!prompt.includes(detail));
    const result = await tools.execute("load-skill", { name });
    assert.equal(result.ok, true);
    assert.ok(JSON.stringify(result.data).includes(detail));
  }
  for (const file of ["app/prompts/runtime/compacted.md", "app/prompts/runtime/decision-limit.md"]) assert.ok(!prompt.includes(await loadGuidance(file)));
    const empty = join(f.root, "empty.md");
    await writeFile(empty, " \n");
    await assert.rejects(loadGuidance(empty), /empty/);
    await assert.rejects(loadGuidance(join(f.root, "missing.md")), /ENOENT/);
  } finally { await f.cleanup(); }
});

test("editable harness instructions preserve payloads without recursive substitutions", async () => {
  const f = await fixture();
  try {
    const file = join(f.root, "harness.md");
    await writeFile(file, "Edited harness behavior.\n{{instructions}}\n{{tools}}\n{{conversation}}");
    const template = await loadHarness(file);
    const prompt = renderHarness(template, {
      instructions: "Keep literal {{conversation}} inside this instruction.",
      history: [{ role: "user", content: "My message includes {{tools}} and quotes: \"hello\"" }], tools: [],
    });
    assert.match(prompt, /Edited harness behavior/);
    assert.match(prompt, /Keep literal \{\{conversation\}\} inside this instruction/);
    const payload = JSON.parse(prompt.split("\n").at(-1)!);
    assert.equal(payload[0].content, 'My message includes {{tools}} and quotes: "hello"');
    await writeFile(file, "Changed after restart.\n{{instructions}}\n{{tools}}\n{{conversation}}");
    assert.match(await loadHarness(file), /Changed after restart/);
    for (const invalid of ["", "Missing payloads.", "{{instructions}}{{tools}}{{conversation}}{{tools}}", "{{instructions}}{{tools}}{{conversation}}{{unknown}}"] ) {
      await writeFile(file, invalid);
      await assert.rejects(loadHarness(file));
    }
  } finally { await f.cleanup(); }
});

test("edited personality Markdown reaches the model on the next launch", async () => {
  const f = await fixture();
  try {
    const directory = join(f.root, "identity");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "augment.md"), "# Augment\nGive concise evidence-based answers.");
    await writeFile(join(directory, "notes.txt"), "Do not load this.");
    const first = await loadPersonality(directory);
    await writeFile(join(directory, "augment.md"), "# Augment\nUse the newly edited voice.");
    const personality = await loadPersonality(directory);
    assert.notEqual(first, personality);
    const provider: Provider = { async next(input) {
      assert.match(input.instructions, /Use the newly edited voice/);
      assert.doesNotMatch(input.instructions, /Do not load this|Give concise evidence/);
      return { kind: "reply", message: "Hello" };
    } };
    const agent = new Agent({ provider, tools: new Tools({ skills: f.skills, cwd: f.root }), personality });
    await agent.run("Hello");
    await writeFile(join(directory, "augment.md"), "   ");
    await assert.rejects(loadPersonality(directory), /empty/);
  } finally { await f.cleanup(); }
});

test("soul updates and personality loading accept long Unicode content but reject empty drafts", async () => {
  const f = await fixture();
  try {
    const directory = join(f.root, "identity");
    await mkdir(directory, { recursive: true });
    const file = join(directory, "soul.md");
    await writeFile(file, "# Soul\nExisting character.\n");
    for (const size of [1999, 2000, 2001, 100000]) {
      const draft = "# Soul" + String.fromCharCode(13, 10) + "😀".repeat(size);
      const content = "# Soul\n" + "😀".repeat(size) + "\n";
      const accepted = await updateSoul(file, draft);
      assert.deepEqual(accepted, { saved: true, characters: Array.from(content).length });
      assert.equal(await readFile(file, "utf8"), content);
      assert.ok((await loadPersonality(directory)).includes(content.trim()));
      assert.equal((await updateSoul(file, content)).saved, false);
    }
    const before = await readFile(file, "utf8");
    await assert.rejects(updateSoul(file, String.fromCharCode(32, 13, 10)), /nonempty/);
    assert.equal(await readFile(file, "utf8"), before);
    await writeFile(file, "  \n");
    await assert.rejects(loadPersonality(directory), /nonempty/);
  } finally { await f.cleanup(); }
});

test("soul editing requires the profiler's current version in the current turn", async () => {
  const f = await fixture();
  try {
    await writeSkill(f.skills,"augment-core-profiler", "Refine the soul.", "Keep it compact.");
    const directory = join(f.root, "identity");
    await mkdir(directory, { recursive: true });
    const file = join(directory, "soul.md");
    await writeFile(file, "# Soul\nOriginal.\n");
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("update-soul", { content: "# Soul\nRevised." })).ok, false);
    await tools.execute("load-skill", { name: "augment-core-profiler" });
    const longSoul = "# Soul\n" + "Enduring character. 😀\n".repeat(5000);
    const result = await tools.execute("update-soul", { content: longSoul });
    assert.equal(result.ok, true);
    if (result.ok) assert.deepEqual(result.data, { saved: true, characters: Array.from(longSoul).length });
    assert.equal(await readFile(file, "utf8"), longSoul);
    assert.equal((await tools.execute("update-soul", { content: "  " })).ok, false);
    assert.equal(await readFile(file, "utf8"), longSoul);
    await writeSkill(f.skills,"augment-core-profiler", "Refine the soul.", "Changed procedure.");
    assert.equal((await tools.execute("update-soul", { content: "Another edit." })).ok, false);
    await tools.execute("load-skill", { name: "augment-core-profiler" });
    tools.beginTurn();
    assert.equal((await tools.execute("update-soul", { content: "Another edit." })).ok, false);
  } finally { await f.cleanup(); }
});

test("an accepted soul edit reaches the next model decision without reloading old conversations", async () => {
  const f = await fixture();
  try {
    await writeSkill(f.skills,"augment-core-profiler", "Refine the soul.", "Keep it compact.");
    const directory = join(f.root, "identity");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "augment.md"), "# Augment\nBase identity and voice.");
    await writeFile(join(directory, "soul.md"), "# Soul\nOld character note.");
    const longSoul = "# Soul\nNew enduring character.\n" + "Lasting character. 😀\n".repeat(300);
    let step = 0;
    const provider: Provider = { async next(input) {
      step++;
      if (step === 1) return { kind: "tool", tool: "load-skill", arguments: { name: "augment-core-profiler" } };
      if (step === 2) return { kind: "tool", tool: "update-soul", arguments: { content: longSoul } };
      assert.match(input.instructions, /Base identity and voice/);
      assert.match(input.instructions, /New enduring character/);
      assert.ok(input.instructions.includes(longSoul.trim()));
      assert.doesNotMatch(input.instructions, /Old character note/);
      assert.equal(JSON.parse(input.history.at(-1)!.content).ok, true);
      return { kind: "reply", message: "Soul refined." };
    } };
    const agent = new Agent({
      provider, tools: new Tools({ skills: f.skills, cwd: f.root }),
      personality: await loadPersonality(directory), refreshPersonality: () => loadPersonality(directory),
    });
    assert.equal(await agent.run("Refine your character from this feedback."), "Soul refined.");
    assert.equal(step, 3);
  } finally { await f.cleanup(); }
});
