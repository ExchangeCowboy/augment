import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm, access, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { dataDirectory, initializeData } from "../../app/paths.ts";
import { runSetup } from "../../app/setup.ts";

test("setup writes tool switches in individual configs, not augment.toml", async () => fixture(async root => {
  await initializeData(resolve("."),root);
  await writeFile(join(root,"config/mods.toml"),'[mods]\nrun-command = true\n');
  const saved=await runSetup(join(root,"config","augment.toml"),async question=>{
    if (question.startsWith("Enable run-command")) return "no";
    if (question.startsWith("Save")) return "yes";
    return "";
  },()=>{});
  assert.equal(saved,true);
  assert.doesNotMatch(await readFile(join(root,"config","augment.toml"),"utf8"),/^\[tools\]/m);
  assert.match(await readFile(join(root,"config","run-command.toml"),"utf8"),/enabled = false/);
}));

test("setup handles indented and quoted enabled settings", async () => fixture(async root => {
  await initializeData(resolve("."),root);
  await writeFile(join(root,"config/mods.toml"),'[mods]\nrun-command = true\n');
  await writeFile(join(root,"config","run_command.toml"),'# custom formatting\n  "enabled" = true\n');
  await runSetup(join(root,"config","augment.toml"),async question=>question.startsWith("Enable run-command") ? "no" : question.startsWith("Save") ? "yes" : "",()=>{});
  const { ToolRegistry }=await import("../../app/tool-registry.ts");
  const registry=new ToolRegistry([resolve("tools"),resolve("mods/run-command/tools")],join(root,"config"));
  assert.equal(registry.enabled("run-command"),false);
}));

test("code refresh retains learned skills, workspace and custom tools",async()=>fixture(async root=>{
  const installed=join(root,"installed"),stage=join(root,"stage");
  for (const name of ["identity","skills/custom","skills/builtin","workspace","config","tools/custom","tools/dream"]) await mkdir(join(installed,name),{recursive:true});
  await mkdir(join(stage,"skills","builtin"),{recursive:true});
  await mkdir(join(stage,"tools","dream"),{recursive:true});
  await writeFile(join(installed,"skills","custom","SKILL.md"),"learned");
  await writeFile(join(installed,"skills","builtin","SKILL.md"),"owner edit");
  await writeFile(join(stage,"skills","builtin","SKILL.md"),"factory default");
  await writeFile(join(installed,"workspace","draft.txt"),"work");
  await writeFile(join(installed,"tools","custom","custom.ts"),"custom tool");
  await writeFile(join(installed,"tools","dream","dream.ts"),"old code");
  await writeFile(join(stage,"tools","dream","dream.ts"),"new code");
  const { preserveInstallation }=await import("../../app/installation-state.ts");
  await preserveInstallation(installed,stage);
  assert.equal(await readFile(join(stage,"skills","custom","SKILL.md"),"utf8"),"learned");
  assert.equal(await readFile(join(stage,"skills","custom","builtin","SKILL.md"),"utf8"),"owner edit");
  assert.equal(await readFile(join(stage,"workspace","draft.txt"),"utf8"),"work");
  assert.equal(await readFile(join(stage,"tools","custom","custom.ts"),"utf8"),"custom tool");
  assert.equal(await readFile(join(stage,"tools","dream","dream.ts"),"utf8"),"new code");
}));

test("setup migrates a quoted legacy tools table",async()=>fixture(async root=>{
  await initializeData(resolve("."),root);
  await writeFile(join(root,"config/mods.toml"),'[mods]\nrun-command = true\n');
  const file=join(root,"config","augment.toml");
  await writeFile(file,'["tools"]\nrun_command = false\n[provider]\ntype = "codex"\n');
  await runSetup(file,async question=>question.startsWith("Enable run-command") ? "yes" : question.startsWith("Save") ? "yes" : "",()=>{});
  const { loadConfig }=await import("../../app/config.ts");
  const { ToolRegistry }=await import("../../app/tool-registry.ts");
  assert.deepEqual((await loadConfig(file)).tools,{});
  assert.equal(new ToolRegistry([resolve("tools"),resolve("mods/run-command/tools")],join(root,"config")).enabled("run-command"),true);
}));

test("failed configuration-set save restores already replaced files",async()=>fixture(async root=>{
  const a=join(root,"a.toml"),b=join(root,"b.toml");
  await writeFile(a,"old a");await writeFile(b,"old b");
  const { commitConfiguration }=await import("../../app/config-transaction.ts");
  const { rename }=await import("node:fs/promises");
  let calls=0;
  await assert.rejects(commitConfiguration([{path:a,before:"old a",content:"new a"},{path:b,before:"old b",content:"new b"}],join(root,"temp"),async(from,to)=>{
    if(++calls===2)throw new Error("simulated later rename failure");
    await rename(from,to);
  }),/simulated later rename failure/);
  assert.equal(await readFile(a,"utf8"),"old a");
  assert.equal(await readFile(b,"utf8"),"old b");
}));

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "augment-layout-v2-"));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}

test("single-root installation keeps belongings inside the product", async () => fixture(async root => {
  const inherited=process.env.AUGMENT_DATA_DIR;delete process.env.AUGMENT_DATA_DIR;
  try { assert.equal(await dataDirectory(root), root); }
  finally { if(inherited===undefined)delete process.env.AUGMENT_DATA_DIR;else process.env.AUGMENT_DATA_DIR=inherited; }
  await initializeData(resolve("."), root);
  for (const name of ["identity/soul.md", "identity/user.md", "identity/souloverride.md",     "app/logs", "app/temp", "workspace", "skills", "config/augment.toml"]) await access(join(root, name));
  await writeFile(join(root,"workspace","owner.txt"),"keep");
  await writeFile(join(root,"identity","soul.md"),"# Soul\nOwner edited.");
  await initializeData(resolve("."), root);
  assert.equal(await readFile(join(root,"workspace","owner.txt"),"utf8"),"keep");
  assert.equal(await readFile(join(root,"identity","soul.md"),"utf8"),"# Soul\nOwner edited.");
}));

async function plugin(root: string, name = "example") {
  const dir=join(root,"tools",name); await mkdir(dir,{recursive:true});
  await writeFile(join(dir,"tool.json"),JSON.stringify({name,description:"Test plugin",usageSkill:"example-use",parameters:{type:"object",properties:{},additionalProperties:false},entry:`${name}.ts`,defaults:{enabled:true}}));
  await writeFile(join(dir,`${name}.ts`),`import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(join(root,"loaded.txt"))}, 'loaded'); export async function execute(context, args) { return {ok:true,data:'plugin result'}; }`);
}

test("discovery seeds per-tool TOML without importing disabled modules", async () => fixture(async root => {
  await plugin(root); await mkdir(join(root,"config"));
  await writeFile(join(root,"config","example.toml"),'# owner settings\nenabled = false\n');
  const { ToolRegistry } = await import("../../app/tool-registry.ts");
  const registry = new ToolRegistry(join(root,"tools"),join(root,"config"));
  assert.deepEqual(registry.specs(),[]);
  await assert.rejects(access(join(root,"loaded.txt")));
  await assert.rejects(registry.execute("example",{},{} as never),/disabled/);
  assert.equal(await readFile(join(root,"config","example.toml"),"utf8"),'# owner settings\nenabled = false\n');
}));

test("new tool folder is discovered and runs without central registration", async () => fixture(async root => {
  await plugin(root);
  const { ToolRegistry } = await import("../../app/tool-registry.ts");
  const registry = new ToolRegistry(join(root,"tools"),join(root,"config"));
  assert.equal(registry.specs()[0].name,"example");
  assert.match(await readFile(join(root,"config","example.toml"),"utf8"),/enabled = true/);
  await assert.rejects(access(join(root,"loaded.txt")));
  const {Tools}=await import('../../app/tools.ts');const {Skills}=await import('../../app/skills.ts');
  const {cp}=await import('node:fs/promises');await cp(resolve('mods/load-skill/tools/load-skill'),join(root,'tools/load-skill'),{recursive:true});
  const skills=new Skills(join(root,'skills'),'unused');await mkdir(join(skills.root,'example-use'),{recursive:true});await writeFile(join(skills.root,'example-use/SKILL.md'),'---\nname: example-use\ndescription: Exercise the custom fixture\n---\nRun only the fixture.\n');
  const tools=new Tools({skills,cwd:root,toolRoot:join(root,'tools'),mods:false});
  assert.equal((await tools.execute('example',{})).ok,false);await assert.rejects(access(join(root,'loaded.txt')));
  assert.equal((await tools.execute('load-skill',{name:'example-use'})).ok,true);
  assert.deepEqual(await tools.execute('example',{}),{ok:true,data:'plugin result'});
  await access(join(root,"loaded.txt"));
}));

test("tool configuration rejects invalid switches and traversal entries", async () => fixture(async root => {
  await plugin(root);
  const { ToolRegistry } = await import("../../app/tool-registry.ts");
  await mkdir(join(root,"config")); await writeFile(join(root,"config","example.toml"),'enabled = "yes"');
  assert.throws(()=>new ToolRegistry(join(root,"tools"),join(root,"config")),/enabled/);
  await writeFile(join(root,"config","example.toml"),'enabled = true');
  const path=join(root,"tools","example","tool.json"); const manifest=JSON.parse(await readFile(path,"utf8"));
  manifest.entry="../outside.ts"; await writeFile(path,JSON.stringify(manifest));
  assert.throws(()=>new ToolRegistry(join(root,"tools"),join(root,"config")),/entry|path|contain/i);
}));

test("symlinked tool directories are rejected before loading", async () => fixture(async root => {
  await mkdir(join(root,"tools")); await mkdir(join(root,"outside"));
  await symlink(join(root,"outside"),join(root,"tools","example"),"dir");
  const { ToolRegistry } = await import("../../app/tool-registry.ts");
  assert.throws(()=>new ToolRegistry(join(root,"tools"),join(root,"config")),/symlink/i);
}));
