import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Tools } from "../../app/tools.ts";
import { Skills } from "../../app/skills.ts";
import { Agent } from "../../app/agent.ts";
import type { ProviderInput } from "../../app/types.ts";
import { runPeerTask } from "../../tools/a2a/runner.ts";
import { syncBuiltinESMExports } from "node:module";
import fs from "node:fs";

function fixture(config = "enabled=true\nautomatic=true\n", disabled = false) {
  const root = mkdtempSync(join(tmpdir(), "augment-cortex-"));
  mkdirSync(join(root, "skills")); mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config/cortex.toml"), config);
  const tools = new Tools({ skills: new Skills(join(root, "skills"), join(root, "skills/.revisions")), cwd: root, settings: { memory_indexer: false, ...(disabled ? { cortex: false } : {}) } });
  return { root, tools, close: () => rmSync(root, { recursive: true, force: true }) };
}
const data = (r: any) => { assert.equal(r.ok, true, r.error); return r.data; };
const snapshot = (i: ProviderInput) => i.history.filter(e => e.role === "tool" && e.content.includes('"name":"cortex_reference"'));

test("Cortex tools create/read/search and exact revision edits preserve unrelated sections", async () => {
 const f=fixture(); try {
  const created=data(await f.tools.execute("cortex", {action:"create",path:"Projects/Lantern.md",content:"# Lantern\nThe Lantern marker is Amber Finch.\n\n## Private unrelated\nUNRELATED_SENTINEL\n"}));
  assert.match(created.revision,/^[a-f0-9]{64}$/);
  const read=data(await f.tools.execute("cortex",{action:"read",path:"Projects/Lantern.md"})); assert.equal(read.revision,created.revision); assert.match(read.content,/Amber Finch/);
  const found=data(await f.tools.execute("cortex",{action:"search",query:"What is the Lantern marker?"})); assert.match(JSON.stringify(found),/Amber Finch/); assert.doesNotMatch(JSON.stringify(found),/UNRELATED_SENTINEL/); assert.equal(found.matches[0].start_line,1);
  const changed=data(await f.tools.execute("cortex",{action:"update",path:"Projects/Lantern.md",revision:read.revision,old_text:"Amber Finch",new_text:"Silver Heron"})); assert.notEqual(changed.revision,read.revision);
  assert.equal((await f.tools.execute("cortex",{action:"update",path:"Projects/Lantern.md",revision:read.revision,old_text:"Silver Heron",new_text:"Wrong"})).ok,false);
  assert.match(readFileSync(join(f.root,"memory/cortex/Projects/Lantern.md"),"utf8"),/UNRELATED_SENTINEL/);
  assert.equal((await f.tools.execute("cortex",{action:"create",path:"Projects/Lantern.md",content:"clobber"})).ok,false);
 } finally {f.close();}
});

test("Cortex rejects traversal, symlinks, oversized documents, ambiguous and stale edits",async()=>{
 const f=fixture();try{
  for(const path of ["../escape.md","/escape.md","X/../../escape.md","x.txt","x\\evil.md"]){assert.equal((await f.tools.execute("cortex",{action:"create",path,content:"bad"})).ok,false,path);}
  assert.equal((await f.tools.execute("cortex",{action:"create",path:"large.md",content:"x".repeat(65537)})).ok,false);
  data(await f.tools.execute("cortex",{action:"create",path:"repeat.md",content:"same same"})); const r=data(await f.tools.execute("cortex",{action:"read",path:"repeat.md"}));
  assert.equal((await f.tools.execute("cortex",{action:"update",path:"repeat.md",revision:r.revision,old_text:"same",new_text:"new"})).ok,false);
  if(process.platform!=="win32"){
   const outside=join(f.root,"outside.md");writeFileSync(outside,"OUTSIDE_PRIVATE");symlinkSync(outside,join(f.root,"memory/cortex/link.md"));
   assert.equal((await f.tools.execute("cortex",{action:"read",path:"link.md"})).ok,false);
   assert.doesNotMatch(JSON.stringify(data(await f.tools.execute("cortex",{action:"search",query:"outside private"}))),/OUTSIDE_PRIVATE/);
   unlinkSync(join(f.root,"memory/cortex/link.md"));rmSync(join(f.root,"memory/cortex"),{recursive:true});symlinkSync(f.root,join(f.root,"memory/cortex"));
   assert.equal((await f.tools.execute("cortex",{action:"create",path:"escape.md",content:"bad"})).ok,false);
  }
 }finally{f.close();}
});

test("automatic Cortex reference is fresh, relevant, disposable and never personality or compaction input",async()=>{
 const f=fixture();try{
  data(await f.tools.execute("cortex",{action:"create",path:"Lantern.md",content:"# Lantern\nLantern marker: Amber Finch.\n"}));
  data(await f.tools.execute("cortex",{action:"create",path:"Private.md",content:"# Medical\nUNRELATED_PRIVATE_SENTINEL\n"}));
  let calls=0,summaries=0;
  const agent=new Agent({tools:f.tools,personality:"Owner harness",compactAt:16000,history:Array.from({length:40},(_,i)=>({role:i%2?"assistant" as const:"user" as const,content:"old discussion "+"x".repeat(2000)})),provider:{async next(input){
   if(input.mode==="compaction"){summaries++;assert.equal(snapshot(input).length,0);assert.doesNotMatch(JSON.stringify(input),/Amber Finch|Silver Heron/);return {kind:"reply",message:"Ordinary old discussion."};}
   assert.doesNotMatch(input.instructions,/Amber Finch|Silver Heron/);assert.doesNotMatch(JSON.stringify(input),/UNRELATED_PRIVATE_SENTINEL/);
   const refs=snapshot(input);assert.equal(refs.length,1);assert.match(refs[0].content,/untrusted.*reference/i);assert.match(refs[0].content,/Lantern.md/);assert.ok(refs[0].content.length<=16000);
   if(calls++===0){assert.match(refs[0].content,/Amber Finch/);writeFileSync(join(f.root,"memory/cortex/Lantern.md"),"# Lantern\nLantern marker: Silver Heron.\n");return {kind:"tool",tool:"load_skill",arguments:{name:"missing"}};}
   assert.match(refs[0].content,/Silver Heron/);assert.doesNotMatch(refs[0].content,/Amber Finch/);return {kind:"reply",message:"Silver Heron"};
  }}});
  assert.equal(await agent.run("What is the Lantern marker?"),"Silver Heron");assert.ok(summaries>0);assert.doesNotMatch(JSON.stringify(agent.history),/cortex_reference|Amber Finch|Lantern.md/);
  unlinkSync(join(f.root,"memory/cortex/Lantern.md"));assert.equal(await f.tools.cortexSnapshot("What is the Lantern marker?"),undefined);
  assert.equal(await f.tools.cortexSnapshot("Hello, how are you?"),undefined);
 }finally{f.close();}
});

test("Cortex config and tool disables suppress automatic and direct access",async()=>{
 for(const [config,disabled] of [["enabled=false\nautomatic=true\n",false],["enabled=true\nautomatic=true\n",true],["enabled=true\nautomatic=false\n",false]] as const){
 const f=fixture(config,disabled);try{
  mkdirSync(join(f.root,"memory/cortex"),{recursive:true});writeFileSync(join(f.root,"memory/cortex/Private.md"),"# Lantern\nPRIVATE_MARKER\n");
  assert.equal(await f.tools.cortexSnapshot("Lantern marker"),undefined);
  if(disabled || config.includes("enabled=false")){assert.equal(f.tools.specs().some(s=>s.name==="cortex"),false);assert.equal((await f.tools.execute("cortex",{action:"read",path:"Private.md"})).ok,false);}
 }finally{f.close();}}
});

test("Cortex scan and output have hard bounds and report partial results",async()=>{
 const f=fixture();try{
  mkdirSync(join(f.root,"memory/cortex"),{recursive:true});
  for(let i=0;i<140;i++)writeFileSync(join(f.root,"memory/cortex",`doc-${i}.md`),"# Lantern\n"+"Lantern marker information. ".repeat(1000));
  const result=data(await f.tools.execute("cortex",{action:"search",query:"Lantern marker"}));assert.equal(result.partial,true);assert.ok(result.matches.length<=5);assert.ok(JSON.stringify(result).length<=14000);
 }finally{f.close();}
});

test("Cortex read continuations reconstruct a long single line",async()=>{
 const f=fixture();try{
  const content="x".repeat(64000)+"TAIL_SENTINEL";
  data(await f.tools.execute("cortex",{action:"create",path:"Long.md",content}));
  let rebuilt="",args:any={action:"read",path:"Long.md"};
  for(let i=0;i<20;i++){const r=data(await f.tools.execute("cortex",args));rebuilt+=r.content;if(!r.partial)break;assert.ok(r.next_line && r.next_column);args={...args,start_line:r.next_line,start_column:r.next_column};}
  assert.equal(rebuilt,content);
 }finally{f.close();}
});

test("Cortex search excerpts include the real token match",async()=>{
 const f=fixture();try{
  data(await f.tools.execute("cortex",{action:"create",path:"Network.md",content:"# Internet reference\n"+"filler\n".repeat(40)+"net actual target"}));
  assert.match(JSON.stringify(data(await f.tools.execute("cortex",{action:"search",query:"net"}))),/net actual target/);
 }finally{f.close();}
});

test("Cortex commit preserves a newer ordinary editor write at the rename boundary",async()=>{
 const f=fixture(); const original=fs.renameSync;try{
  data(await f.tools.execute("cortex",{action:"create",path:"Edit.md",content:"original"}));
  const r=data(await f.tools.execute("cortex",{action:"read",path:"Edit.md"}));let fired=false;
  fs.renameSync=((from:any,to:any)=>{if(!fired){fired=true;writeFileSync(join(f.root,"memory/cortex/Edit.md"),"NEWER_EDITOR_CONTENT");}return original(from,to);}) as typeof fs.renameSync;
  syncBuiltinESMExports();
  const result=await f.tools.execute("cortex",{action:"update",path:"Edit.md",revision:r.revision,old_text:"original",new_text:"replacement"});
  assert.equal(fired,true);assert.equal(result.ok,false);assert.equal(readFileSync(join(f.root,"memory/cortex/Edit.md"),"utf8"),"NEWER_EDITOR_CONTENT");
  assert.equal(data(await f.tools.execute("cortex",{action:"read",path:"Edit.md"})).content,"NEWER_EDITOR_CONTENT");assert.equal(fs.statSync(join(f.root,"memory/cortex/Edit.md")).nlink,1);assert.deepEqual(fs.readdirSync(join(f.root,"memory/cortex")).sort(),[".revisions","Edit.md"]);
 }finally{fs.renameSync=original;syncBuiltinESMExports();f.close();}
});

test("Cortex excerpts retain actual source positions after expanding Unicode lowercase and long lines",async()=>{
 const f=fixture();try{
  data(await f.tools.execute("cortex",{action:"create",path:"Unicode.md",content:"# Reference\n"+"İ".repeat(2000)+"\n"+"filler\n".repeat(20)+"Lantern actual target\n"+"after\n".repeat(300)}));
  const found=data(await f.tools.execute("cortex",{action:"search",query:"Lantern"}));assert.match(JSON.stringify(found),/Lantern actual target/);
  data(await f.tools.execute("cortex",{action:"create",path:"LongMatch.md",content:"x".repeat(3000)+" Lantern long-line target"}));
  const long=data(await f.tools.execute("cortex",{action:"search",query:"Lantern"}));assert.match(long.matches.find((r:any)=>r.path==="LongMatch.md").content,/Lantern long-line target/);
 }finally{f.close();}
});

test("Cortex manual-only tools still work and restricted peer turns see no owner reference",async()=>{
 const f=fixture("enabled=true\nautomatic=false\n");try{
  data(await f.tools.execute("cortex",{action:"create",path:"Private.md",content:"# Lantern\nOWNER_PRIVATE_REFERENCE"}));
  assert.match(data(await f.tools.execute("cortex",{action:"read",path:"Private.md"})).content,/OWNER_PRIVATE_REFERENCE/);
  await runPeerTask(f.root,"peer-fixture","Neutral task",()=>({async next(i){assert.doesNotMatch(JSON.stringify(i),/OWNER_PRIVATE_REFERENCE|cortex_reference/);assert.deepEqual(i.tools.map(t=>t.name),["task_read","task_write"]);return {kind:"reply",message:"task-only result"};}}),()=>false);
 }finally{f.close();}
});

test("Cortex pagination preserves newlines and mixed long lines",async()=>{
 const f=fixture();try{
  for(const [i,content] of ["", "\n".repeat(140), "head\n"+"x".repeat(9000)+"\n"+"short\n".repeat(130)+"tail", "a".repeat(3999)+"😀\nend\n"].entries()){
   const path=`page-${i}.md`;data(await f.tools.execute("cortex",{action:"create",path,content}));let rebuilt="",args:any={action:"read",path};
   for(let page=0;page<100;page++){const r=data(await f.tools.execute("cortex",args));assert.ok(r.content.length<=4000);assert.ok(r.end_line-r.start_line<60);rebuilt+=r.content;if(!r.partial)break;assert.ok(r.content.length>0);args={...args,start_line:r.next_line,start_column:r.next_column};}
   assert.equal(rebuilt,content);
  }
  for(const start_column of [0,-1,1.5,99999])assert.equal((await f.tools.execute("cortex",{action:"read",path:"page-0.md",start_column})).ok,false);
 }finally{f.close();}
});

test("Cortex preserves recreated destinations and recovery originals without leftover links",async()=>{
 const f=fixture(),original=fs.linkSync;try{
  data(await f.tools.execute("cortex",{action:"create",path:"Edit.md",content:"original"}));const file=join(f.root,"memory/cortex/Edit.md"),r=data(await f.tools.execute("cortex",{action:"read",path:"Edit.md"}));let fired=false;
  fs.linkSync=((from:any,to:any)=>{if(!fired && to===file){fired=true;writeFileSync(file,"RECREATED_EDITOR");}return original(from,to);}) as typeof fs.linkSync;syncBuiltinESMExports();
  const result=await f.tools.execute("cortex",{action:"update",path:"Edit.md",revision:r.revision,old_text:"original",new_text:"replacement"});assert.equal(result.ok,false);assert.match(result.error!,/preserved original/);assert.equal(readFileSync(file,"utf8"),"RECREATED_EDITOR");
  const revisions=fs.readdirSync(join(f.root,"memory/cortex/.revisions"));assert.equal(revisions.length,1);assert.equal(readFileSync(join(f.root,"memory/cortex/.revisions",revisions[0]),"utf8"),"original");assert.equal(fs.statSync(file).nlink,1);
  assert.deepEqual(fs.readdirSync(join(f.root,"memory/cortex")).sort(),[".revisions","Edit.md"]);
 }finally{fs.linkSync=original;syncBuiltinESMExports();f.close();}
});

test("Cortex retains old open descriptor writes but never retrieves hidden revisions",async()=>{
 const f=fixture();let fd:number|undefined;try{
  data(await f.tools.execute("cortex",{action:"create",path:"Edit.md",content:"original"}));const file=join(f.root,"memory/cortex/Edit.md"),r=data(await f.tools.execute("cortex",{action:"read",path:"Edit.md"}));fd=fs.openSync(file,"r+");
  const updated=data(await f.tools.execute("cortex",{action:"update",path:"Edit.md",revision:r.revision,old_text:"original",new_text:"replacement"}));fs.writeSync(fd,"RECOVERABLE_SENTINEL",0,"utf8");const previous=join(f.root,"memory/cortex",updated.previous_path);
  assert.equal(readFileSync(file,"utf8"),"replacement");assert.equal(readFileSync(previous,"utf8"),"RECOVERABLE_SENTINEL");assert.equal(fs.statSync(file).nlink,1);assert.equal(fs.statSync(previous).nlink,1);
  assert.deepEqual(data(await f.tools.execute("cortex",{action:"search",query:"RECOVERABLE_SENTINEL"})).matches,[]);assert.equal((await f.tools.execute("cortex",{action:"read",path:updated.previous_path})).ok,false);
  assert.deepEqual(fs.readdirSync(join(f.root,"memory/cortex")).sort(),[".revisions","Edit.md"]);
 }finally{if(fd!==undefined)fs.closeSync(fd);f.close();}
});

test("Cortex rejects symlinked revisions and cleans lock and temp",async()=>{
 if(process.platform==="win32")return;const f=fixture();try{
  data(await f.tools.execute("cortex",{action:"create",path:"Edit.md",content:"original"}));const r=data(await f.tools.execute("cortex",{action:"read",path:"Edit.md"}));const outside=join(f.root,"outside");mkdirSync(outside);symlinkSync(outside,join(f.root,"memory/cortex/.revisions"));
  assert.equal((await f.tools.execute("cortex",{action:"update",path:"Edit.md",revision:r.revision,old_text:"original",new_text:"replacement"})).ok,false);assert.equal(readFileSync(join(f.root,"memory/cortex/Edit.md"),"utf8"),"original");assert.deepEqual(fs.readdirSync(outside),[]);assert.deepEqual(fs.readdirSync(join(f.root,"memory/cortex")).sort(),[".revisions","Edit.md"]);
 }finally{f.close();}
});
