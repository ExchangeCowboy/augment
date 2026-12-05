import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { ModRegistry } from "../../app/mods.ts";
import { Skills } from "../../app/skills.ts";
import { Tools } from "../../app/tools.ts";
import { JSDOM } from "jsdom";

type FixtureOptions={version?:string|number;skills?:boolean;tools?:boolean;widgets?:boolean;hook?:string;toolName?:string};
async function packageFixture(mods:string,id:string,options:FixtureOptions={}){
 const folder=join(mods,id);await mkdir(folder,{recursive:true});
 const version=options.version===undefined?'"1.0"':JSON.stringify(options.version);
 await writeFile(join(folder,"mod.toml"),`Id = "${id}"\nFriendlyName = "${id} package"\nFriendlyDescription = "External test package ${id}."\nAugmentVersion = ${version}\nVersion = "0.1.0"\nSkills = ${options.skills??true}\nTools = ${options.tools??true}\nWidgets = ${options.widgets??true}\n`);
 if(options.skills??true){await mkdir(join(folder,"skills",id+"-guide"),{recursive:true});await writeFile(join(folder,"skills",id+"-guide","SKILL.md"),`---\nname: ${id}-guide\ndescription: "Fixture guidance"\n---\n\nUse the ${id} fixture.\n`);}
 if(options.tools??true){const name=options.toolName??id+"_tool";await mkdir(join(folder,"tools",name),{recursive:true});await writeFile(join(folder,"tools",name,"tool.json"),JSON.stringify({name,description:`${id} fixture tool`,usageSkill:id+"-guide",parameters:{type:"object",properties:{},additionalProperties:false},entry:`${name}.ts`,defaults:{enabled:true}}));await writeFile(join(folder,"tools",name,`${name}.ts`),`export async function execute(){return {ok:true,data:{package:${JSON.stringify(id)}}};}\n`);}
 if(options.widgets??true){await mkdir(join(folder,"widgets"),{recursive:true});await writeFile(join(folder,"widgets",id+"-note.toml"),`Id = "${id}-note"\nFriendlyName = "${id} note"\nText = "Plain fixture text for ${id}."\n`);}
 if(options.hook!==undefined)await writeFile(join(folder,"mod.ts"),options.hook);
 return folder;
}

async function roots(){const root=await mkdtemp(join(tmpdir(),"augment-mods-"));for(const name of ["mods","config","skills","skills/.revisions","memory","identity","workspace","core-tools"])await mkdir(join(root,name),{recursive:true});for(const file of ["identity/soul.md","identity/user.md","identity/souloverride.md"])await writeFile(join(root,file),"# Fixture\n");return {root,mods:join(root,"mods"),config:join(root,"config")};}

test("external 1.0 package registers real lazy tool, local skill, text widget and lifecycle while desired state waits for restart",async()=>{
 const f=await roots();try{
  const hook=`import {appendFile} from "node:fs/promises";import {join} from "node:path";export async function onLaunch(tools){await appendFile(join(tools.root,"memory","hooks.txt"),"launch\\n");}export async function onNewSession(tools){await appendFile(join(tools.root,"memory","hooks.txt"),"new\\n");}\n`;
  await packageFixture(f.mods,"fixture",{hook});
  await writeFile(join(f.config,"mods.toml"),"[mods]\nfixture = false\n");
  const discovered=new ModRegistry(f.mods,f.config);assert.equal(discovered.statuses()[0].augmentVersion,"1.0");assert.equal(discovered.statuses()[0].running,false);await discovered.setEnabled("fixture",true);assert.equal(discovered.statuses()[0].pendingRestart,true);
  const mods=new ModRegistry(f.mods,f.config),skills=new Skills(join(f.root,"skills"),join(f.root,"skills/.revisions"));
  const tools=new Tools({skills,cwd:join(f.root,"workspace"),toolRoot:join(f.root,"core-tools"),mods});
  assert.equal(mods.statuses()[0].running,true);
  assert.ok(tools.specs().some(spec=>spec.name==="fixture_tool"));
  await cp(resolve('mods/load-skill/tools/load-skill'),join(f.root,'core-tools/load-skill'),{recursive:true});
  const readerTools=new Tools({skills,cwd:join(f.root,'workspace'),toolRoot:join(f.root,'core-tools'),mods});
  assert.equal((await readerTools.execute('load-skill',{name:'fixture-guide'})).ok,true);
  assert.deepEqual((await readerTools.execute("fixture_tool",{})).data,{package:"fixture"});
  assert.ok((await skills.catalog()).some(skill=>skill.name==="fixture-guide"));
  assert.match((await skills.load("fixture-guide")).content,/fixture/);
  assert.deepEqual(mods.widgets().map(widget=>[widget.id,widget.title,widget.text]),[["mod:fixture:fixture-note","fixture note","Plain fixture text for fixture."]]);
  await tools.lifecycle("launch");await tools.lifecycle("new");assert.equal(await readFile(join(f.root,"memory/hooks.txt"),"utf8"),"launch\nnew\n");
  await mods.setEnabled("fixture",false);const pending=mods.statuses()[0];assert.equal(pending.running,true);assert.equal(pending.desired,false);assert.equal(pending.pendingRestart,true);
  assert.equal((await readerTools.execute("fixture_tool",{})).ok,true,"running registry must not hot-unload");
  const replacement=(await readFile(join(f.mods,"fixture/mod.toml"),"utf8")).replace('Version = "0.1.0"','Version = "9.9.9"');await writeFile(join(f.mods,"fixture/mod.toml"),replacement);
  const restarted=new ModRegistry(f.mods,f.config);assert.equal(restarted.statuses()[0].desired,false,"manifest updates must not reset owner choice");assert.equal(restarted.statuses()[0].running,false);
  const disabledTools=new Tools({skills:new Skills(join(f.root,"skills"),join(f.root,"skills/.revisions")),cwd:join(f.root,"workspace"),toolRoot:join(f.root,"core-tools"),mods:restarted});assert.equal(disabledTools.registry.has("fixture_tool"),false);await disabledTools.lifecycle("launch");assert.equal(await readFile(join(f.root,"memory/hooks.txt"),"utf8"),"launch\nnew\n");
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test("absent component flags are false and never discover their package-local content",async()=>{
 const f=await roots();try{
  const folder=await packageFixture(f.mods,"absent",{});
  const manifest=join(folder,"mod.toml");await writeFile(manifest,(await readFile(manifest,"utf8")).replace(/^(Skills|Tools|Widgets) = .*\n/gm,""));
  const registry=new ModRegistry(f.mods,f.config);assert.equal(registry.statuses()[0].error,null);await registry.setEnabled("absent",true);
  const active=new ModRegistry(f.mods,f.config);assert.equal(active.statuses()[0].running,true);assert.deepEqual(active.statuses()[0].components,{skills:false,tools:false,widgets:false});assert.deepEqual(active.toolRoots(),[]);assert.deepEqual(active.skillRoots(),[]);assert.deepEqual(active.widgets(),[]);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test("disabled packages do not import executable module top levels",async()=>{
 const f=await roots();try{const marker=join(f.root,"IMPORTED");await packageFixture(f.mods,"disabled",{hook:`import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(marker)},"bad");`});await writeFile(join(f.config,"mods.toml"),"[mods]\ndisabled = false\n");const mods=new ModRegistry(f.mods,f.config);const tools=new Tools({skills:new Skills(join(f.root,"skills"),join(f.root,"skills/.revisions")),cwd:join(f.root,"workspace"),toolRoot:join(f.root,"core-tools"),mods});await tools.lifecycle("launch");await tools.lifecycle("new");assert.equal(existsSync(marker),false);assert.equal(tools.registry.has("disabled_tool"),false);}finally{await rm(f.root,{recursive:true,force:true});}
});

test("valid prototype-like mod Id defaults off as an own boolean choice",async()=>{
 const f=await roots();try{await packageFixture(f.mods,"constructor",{});const mods=new ModRegistry(f.mods,f.config);assert.equal(mods.statuses()[0].desired,false);assert.equal(mods.statuses()[0].running,false);}finally{await rm(f.root,{recursive:true,force:true});}
});

test("skill discovery rejects duplicate package and owner instructions",async()=>{
 const f=await roots();try{await packageFixture(f.mods,"readonly",{});const mods=new ModRegistry(f.mods,f.config);await mods.setEnabled("readonly",true);const skills=new Skills(join(f.root,"skills"),join(f.root,"skills/.revisions"));new Tools({skills,cwd:join(f.root,"workspace"),toolRoot:join(f.root,"core-tools"),mods:new ModRegistry(f.mods,f.config)});await mkdir(join(f.root,"skills/readonly-guide"));await writeFile(join(f.root,"skills/readonly-guide/SKILL.md"),"---\nname: readonly-guide\ndescription: Owner duplicate\n---\n\nDuplicate.\n");await assert.rejects(skills.catalog(),/collision/);}finally{await rm(f.root,{recursive:true,force:true});}
});

import './mod-admission.test.ts';

test("clock-owned ZIP support lives only in the clock package",()=>{
 assert.equal(existsSync(new URL('../../app/dependencies/zip-timezone.ts',import.meta.url)),false);
 assert.equal(existsSync(new URL('../../mods/clock/tools/clock/zip-timezone.ts',import.meta.url)),true);
});

test("normal typecheck includes package-local TypeScript sources",async()=>{
 const config=JSON.parse(await readFile(new URL('../tsconfig.json',import.meta.url),'utf8'));assert.ok(config.include.includes('../mods/**/*.ts'));
});

test("missing, numeric, and unsupported AugmentVersion fail closed without importing hooks",async()=>{
 const f=await roots();try{
  const marker=join(f.root,"IMPORTED");const hook=`import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(marker)},"bad");export async function onLaunch(){}\n`;
  await packageFixture(f.mods,"numeric",{version:1,hook});await packageFixture(f.mods,"future",{version:"2.0",hook});await packageFixture(f.mods,"missing",{hook});
  await writeFile(join(f.mods,"missing/mod.toml"),(await readFile(join(f.mods,"missing/mod.toml"),"utf8")).replace(/^AugmentVersion.*\n/m,""));
  const mods=new ModRegistry(f.mods,f.config);const statuses=mods.statuses();assert.equal(statuses.length,3);for(const status of statuses){assert.equal(status.running,false);assert.match(status.error??"",/AugmentVersion|supported/i);}
  const tools=new Tools({skills:new Skills(join(f.root,"skills"),join(f.root,"skills/.revisions")),cwd:join(f.root,"workspace"),toolRoot:join(f.root,"core-tools"),mods});await tools.lifecycle("launch");assert.equal(existsSync(marker),false);assert.equal(tools.specs().some(spec=>spec.name.endsWith("_tool")),false);assert.deepEqual(mods.widgets(),[]);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test("false component flags ignore package-local content and duplicate active tools are rejected",async()=>{
 const f=await roots();try{
  const ignored=await packageFixture(f.mods,"ignored",{skills:false,tools:false,widgets:false,hook:'throw new Error("disabled hook imported");'});await mkdir(join(ignored,"tools","bad"),{recursive:true});await writeFile(join(ignored,"tools/bad/tool.json"),"not json");
  await packageFixture(f.mods,"one",{skills:false,widgets:false,toolName:"collision"});await packageFixture(f.mods,"two",{skills:false,widgets:false,toolName:"collision"});
  const discovered=new ModRegistry(f.mods,f.config);for(const id of ["ignored","one","two"])await discovered.setEnabled(id,true);const mods=new ModRegistry(f.mods,f.config);assert.equal(mods.statuses().find(status=>status.id==="ignored")?.error,null);assert.equal(mods.toolRoots().some(path=>path===join(ignored,"tools")),false);
  assert.throws(()=>new Tools({skills:new Skills(join(f.root,"skills"),join(f.root,"skills/.revisions")),cwd:join(f.root,"workspace"),toolRoot:join(f.root,"core-tools"),mods}),/duplicate|collision/i);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test("invalid IDs, schema, symlink paths and broken component metadata are bounded and inert",async()=>{
 const f=await roots();try{
  await packageFixture(f.mods,"badid",{});await writeFile(join(f.mods,"badid/mod.toml"),(await readFile(join(f.mods,"badid/mod.toml"),"utf8")).replace('Id = "badid"','Id = "different"'));
  await packageFixture(f.mods,"schema",{});await writeFile(join(f.mods,"schema/mod.toml"),(await readFile(join(f.mods,"schema/mod.toml"),"utf8"))+'Unknown = true\n');
  await packageFixture(f.mods,"broken",{});await writeFile(join(f.mods,"broken/tools/broken_tool/tool.json"),'{bad json');
  const outside=join(f.root,"outside");await mkdir(outside);await symlink(outside,join(f.mods,"linked"));
  const mods=new ModRegistry(f.mods,f.config);assert.equal(mods.statuses().length,4);for(const status of mods.statuses()){assert.ok(status.error,status.id);assert.equal(status.running,false);assert.ok((status.error??'').length<=300);}assert.deepEqual(mods.toolRoots(),[]);assert.deepEqual(mods.skillRoots(),[]);assert.deepEqual(mods.widgets(),[]);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test("Admin metadata exposes exact 1.0 running/pending state and saves restart-only toggles",async()=>{
 const assets=new URL('../../app/webui/assets/',import.meta.url),dom=new JSDOM(await readFile(new URL('admin.html',assets),'utf8'),{url:'http://127.0.0.1:9007/admin',runScripts:'outside-only'});try{
  const w=dom.window;let posted:any;const payload={restartRequired:true,supportedAugmentVersions:['1.0'],mods:[{id:'fixture',friendlyName:'Fixture',friendlyDescription:'Plain fixture',augmentVersion:'1.0',version:'0.1.0',components:{skills:true,tools:true,widgets:true},desired:true,running:true,pendingRestart:false,error:null}]};
  w.fetch=(async(path:any,options:any)=>{const p=String(path);let value:any=p==='/api/admin'?{webui:true}:p==='/api/effects'?{revision:0,enabled:true,preset:'clean',duration:200}:payload;if(p==='/api/mods'&&options?.body){posted=JSON.parse(options.body);value={...payload,mods:[{...payload.mods[0],desired:false,pendingRestart:true}]};}return {status:200,ok:true,json:async()=>value};})as any;
  w.eval(await readFile(new URL('reveal.js',assets),'utf8'));w.eval(await readFile(new URL('ui.js',assets),'utf8'));await new Promise(resolve=>setTimeout(resolve,30));
  assert.match(w.document.querySelector('#mods-list')!.textContent!,/AugmentVersion 1\.0.*running/s);const toggle=w.document.querySelector<HTMLInputElement>('#mods-list input')!;toggle.click();await new Promise(resolve=>setTimeout(resolve,30));assert.deepEqual(posted,{id:'fixture',enabled:false});assert.match(w.document.querySelector('#mods-list')!.textContent!,/pending restart/);assert.match(w.document.querySelector('#mods-status')!.textContent!,/Apply saved Mods/);
 }finally{dom.window.close();}
});

test("active mod widget is real dock catalog plain text with no HTML or static asset surface",async()=>{
 const assets=new URL('../../app/webui/assets/',import.meta.url),dom=new JSDOM(await readFile(new URL('index.html',assets),'utf8'),{url:'http://127.0.0.1:9007/?edit-layout',runScripts:'outside-only',pretendToBeVisual:true});try{
  const w=dom.window,d=w.document;(w as any).structuredClone=structuredClone;w.matchMedia=()=>({matches:false})as any;Object.defineProperty(d.querySelector('#dock'),'clientWidth',{get:()=>1200});
  w.eval(await readFile(new URL('dock.js',assets),'utf8'));const settings=(w as any).AugmentDock.defaults();
  const api=async(path:string)=>path==='/api/mod-widgets'?{widgets:[{id:'mod:fixture:note',packageId:'fixture',title:'Fixture note',text:'Literal <img src=x onerror=bad()> text'}]}:path==='/api/widgets'?settings:path==='/api/self'?{id:'Augment',agents:[{id:'Augment'}]}:path.startsWith('/api/backchatter')?{records:[],next:null,notice:'fixture'}:undefined;
  await (w as any).AugmentDock.init(api);await new Promise(resolve=>setTimeout(resolve,20));const option=[...d.querySelectorAll<HTMLOptionElement>('#widget-add option')].find(option=>option.value==='mod:fixture:note'&&option.textContent==='Fixture note');assert.ok(option);(d.querySelector('#widget-add')as HTMLSelectElement).value='mod:fixture:note';(d.querySelector('#widget-add-button')as HTMLButtonElement).click();const panel=d.querySelector('[data-widget-id="mod:fixture:note"]')!;assert.equal(panel.textContent?.includes('Literal <img'),true);assert.equal(panel.querySelector('img'),null);
 }finally{dom.window.close();}
});
