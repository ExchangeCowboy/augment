import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, cp, readFile, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { Tools } from "../../app/tools.ts";
import { Skills } from "../../app/skills.ts";
import { RememberStore } from "../../mods/remember/store.ts";
import { parseConfig } from "../../app/config.ts";
import { initializeData } from "../../app/paths.ts";
import { preserveInstallation } from "../../app/installation-state.ts";
const product=resolve(import.meta.dirname,"../..");
const obsolete=["tool.json","dream.ts","runtime.ts","dream.md","dream-harness.md","schedule-dream.ps1"].map(file=>"tools/dream/"+file);
const noEdit={content:"",reason:"",conflicts:[]};
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),"augment-dream-mod-"));
 await cp(join(product,"config"),join(root,"config"),{recursive:true});
 await cp(join(product,"skills"),join(root,"skills"),{recursive:true});
 await initializeData(product,root);return root;
}
function tools(root:string,settings={}){return new Tools({skills:new Skills(join(root,"skills"),join(root,"skills/.revisions")),cwd:join(root,"workspace"),settings});}
async function until(check:()=>boolean){for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}throw Error("Fixture wait timed out.");}

test("Dream uses established discovery, report dispatch and restart-only mod choices",async()=>{
 const root=await fixture();try{
  let t=tools(root);await t.mods!.setEnabled('load-skill',true);t=tools(root);assert.equal((await t.execute('load-skill',{name:'dream-use'})).ok,true);const status=t.mods!.statuses().find(mod=>mod.id==="dream")!;
  assert.equal(status.running,true);assert.equal(status.augmentVersion,"1.0");assert.equal((await t.execute("dream",{})).ok,true);
  const store=new RememberStore(root);await store.save("keep",[{role:"user",content:"Keep this pending experience."}]);const id=store.batch(store.pending());
  const config=await readFile(join(root,"config/dream.toml"),"utf8");
  await t.mods!.setEnabled("dream",false);assert.equal(t.enabled("dream"),true);
  t=tools(root);assert.equal(t.enabled("dream"),false);assert.equal(t.registry.has("dream"),false);assert.equal((await t.execute("dream",{})).ok,false);
  assert.equal(String(store.reports()[0].id),id);assert.equal(await readFile(join(root,"config/dream.toml"),"utf8"),config);
  await t.mods!.setEnabled("dream",true);assert.equal(t.enabled("dream"),false);t=tools(root);assert.equal(t.enabled("dream"),true);assert.equal(String(store.reports()[0].id),id);
 }finally{await rm(root,{recursive:true,force:true});}
});
for(const mode of ["legacy","tool","mod","combined"])test("Dream preserves explicit disables: "+mode,async()=>{
 const root=await fixture();try{
  const settings=mode==="legacy"||mode==="combined"?parseConfig({tools:{dream:false}}).tools:{};
  if(mode==="tool"||mode==="combined")await writeFile(join(root,"config/dream.toml"),"# saved owner settings\nenabled = false\nmax_batches = 7\n");
  if(mode==="mod"||mode==="combined")await writeFile(join(root,"config/mods.toml"),"[mods]\ndream = false\n");
  const t=tools(root,settings);assert.equal(t.enabled("dream"),false);assert.equal(t.specs().some(tool=>tool.name==="dream"),false);assert.equal((await t.execute("dream",{})).ok,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test("old create-only config gets Dream timeout default without overwriting owner bytes",async()=>{
 const root=await fixture();try{
  const content="# Owner choice\nenabled = true\nmax_batches = 7\n";await writeFile(join(root,"config/dream.toml"),content);
  const t=tools(root);assert.equal(t.toolConfig("dream").max_batches,7);assert.equal(t.toolConfig("dream").timeout_seconds,300);
  assert.equal(await readFile(join(root,"config/dream.toml"),"utf8"),content);
  await writeFile(join(root,"config/dream.toml"),content+"timeout_seconds = 17\n");assert.equal(tools(root).toolConfig("dream").timeout_seconds,17);
  await writeFile(join(root,"config/dream.toml"),content+"timeout_seconds = 0\n");assert.throws(()=>tools(root),/timeout_seconds/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test("disabled standalone CLI never imports Dream runtime or initializes a provider",async()=>{
 const root=await fixture();try{
  await writeFile(join(root,"config/mods.toml"),"[mods]\ndream = false\n");
  const trap=join(root,"trap.mjs");await writeFile(trap,`import {registerHooks} from 'node:module';registerHooks({resolve(specifier,context,next){if(specifier.includes('/mods/dream/')&&specifier.endsWith('.ts'))throw Error('DREAM_IMPORT_TRAP');return next(specifier,context);}});`);
  const result=spawnSync(process.execPath,["--import",trap,join(product,"app/cli.ts"),"dream"],{cwd:product,env:{...process.env,AUGMENT_DATA_DIR:root},encoding:"utf8"});
  assert.equal(result.status,1);assert.match(result.stderr,/Dreaming is disabled/);assert.doesNotMatch(result.stderr,/DREAM_IMPORT_TRAP|credentials|Provider/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test("legacy memory update refuses before changing original belongings",async()=>{
 const installed=await fixture(),stage=await fixture();try{await mkdir(join(installed,'memory/history'),{recursive:true});await writeFile(join(installed,'memory/history','owner.json'),'private fixture');await cp(join(product,'mods'),join(stage,'mods'),{recursive:true});await assert.rejects(preserveInstallation(installed,stage),/fresh installation/);assert.equal(await readFile(join(installed,'memory/history','owner.json'),'utf8'),'private fixture');}finally{await rm(installed,{recursive:true,force:true});await rm(stage,{recursive:true,force:true});}
});

test('native updater refuses legacy memory before ownership/stop/staging or data mutation',async()=>{
 const installed=await fixture(),incoming=await fixture();try{await cp(join(product,'mods/remember'),join(incoming,'mods/remember'),{recursive:true});await mkdir(join(installed,'memory/history'),{recursive:true});const original='synthetic retained owner record';await writeFile(join(installed,'memory/history/old.json'),original);const result=spawnSync('python3',['-B','-c',`import importlib.util,pathlib,sys
spec=importlib.util.spec_from_file_location('u',sys.argv[1]);u=importlib.util.module_from_spec(spec);spec.loader.exec_module(u)
def denied(*a):raise AssertionError('ownership/consumer action before legacy refusal')
u.ownership=denied
try:u.update(pathlib.Path(sys.argv[2]),pathlib.Path(sys.argv[3]))
except ValueError as error:assert 'Legacy conversation memory detected' in str(error);print(str(error))
else:raise AssertionError('legacy update unexpectedly accepted')
`,join(product,'app/update.py'),installed,incoming],{encoding:'utf8'});assert.equal(result.status,0,result.stdout+result.stderr);assert.match(result.stdout,/explicit owner-managed fresh installation/);assert.equal(await readFile(join(installed,'memory/history/old.json'),'utf8'),original);}finally{await rm(installed,{recursive:true,force:true});await rm(incoming,{recursive:true,force:true});}
});
