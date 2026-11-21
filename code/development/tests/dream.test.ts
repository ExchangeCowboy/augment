import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, cp } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { ExperienceStore } from "../../app/experience.ts";
import { Tools } from "../../app/tools.ts";
import { Skills } from "../../app/skills.ts";
import { dreamMemory } from "../../tools/dream/dream.ts";
import { initializeData as initializeDreamFiles } from "../../app/paths.ts";
import { MemoryStore } from "../../app/memory-store.ts";
import type { Provider } from "../../app/types.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import { runProcess } from "../../app/process.ts";
import { Sessions } from "../../app/session.ts";

async function fixture(work: (root:string,tools:Tools)=>Promise<void>) {
  const root = await mkdtemp(join(tmpdir(),"augment-dream-"));
  try {
    await cp(resolve("config"),join(root,"config"),{recursive:true});
    await cp(resolve("skills"),join(root,"skills"),{recursive:true});
    await initializeDreamFiles(resolve("."),root);
    const tools = new Tools({skills:new Skills(join(root,"skills"),join(root,"skills",".revisions")),cwd:root});
    await work(root,tools);
  } finally { await rm(root,{recursive:true,force:true}); }
}
const empty = {changes:[],files:{},report:"Reviewed the day.",conflicts:[]};
const reply = (value:unknown): Provider => ({async next(){return {kind:"reply",message:JSON.stringify(value)};}});

test("session capture uses only an explicitly supplied experience store",async()=>fixture(async(root,tools)=>{
  const plain=new Sessions(join(root,"arbitrary-transcripts"));
  await plain.save("unconnected",[{role:"user",content:"Unconnected fixture."}]);
  assert.equal(tools.experiences.pendingCount(),0);
  const connected=new Sessions(join(root,"other-transcripts"),tools.experiences);
  await connected.save("connected",[{role:"user",content:"Connected fixture."}]);
  assert.equal(tools.experiences.search({query:"Connected"}).results.length,1);
}));

test("daily capture is idempotent and archival retains new arrivals and exact source",async()=>fixture(async(root,tools)=>{
  const store=tools.experiences;
  const entries=[{role:"user" as const,content:"My project is Orchard."}];
  store.capture("chat-one",entries);store.capture("chat-one",entries);
  assert.equal(store.search({query:"Orchard"}).results.length,1);
  const batch=store.batch()!;
  store.capture("chat-one",[...entries,{role:"assistant",content:"The Orchard project is noted."}]);
  store.finish(batch,"done");
  assert.equal(store.search({query:"Orchard",layer:"today"}).results.length,1);
  assert.equal(store.search({query:"Orchard",layer:"core"}).results.length,1);
  store.capture("chat-one",entries);
  assert.equal(store.search({query:"Orchard",layer:"core"}).results.length,1);
  const release=store.acquire();assert.throws(()=>store.acquire(),/already running/);release();
  assert.equal(new ExperienceStore(root).reports().length,1);
  store.reports(true);
  assert.equal(store.reports(true).length,0);
  assert.equal(store.reports().length,1,"Augment can inspect a report after it was shown at startup");
}));

test("dream saves grounded knowledge, profile and report; replay does not duplicate",async()=>fixture(async(root,tools)=>{
  tools.experiences.capture("chat-two",[{role:"user",content:"I grow apples."}]);
  const proposal={changes:[{source:0,memory:{information:"The user grows apples.",context:"Explicit statement",keywords:"apples orchard",event_date:"",entry_index:0,quote:"I grow apples.",historical:false},supersede_ids:[]}],files:{user:{content:"# User\nGrows apples.\n",reason:"Explicitly shared occupation."}},report:"Remembered apple growing.",conflicts:[]};
  await dreamMemory({tools,provider:reply(proposal),guidance:"test",maxBatches:1});
  assert.equal((await tools.memories.search({query:"apples"})).results.length,1);
  assert.match(await readFile(tools.userFile,"utf8"),/Grows apples/);
  const id=tools.experiences.reports()[0].id;
  await dreamMemory({tools,provider:reply(proposal),guidance:"test",id});
  assert.equal((await tools.memories.search({query:"apples"})).results.length,1);
  assert.equal(tools.experiences.search({query:"apples",layer:"today"}).results.length,0);
  assert.equal(tools.experiences.search({query:"apples",layer:"core"}).results.length,1);
  assert.match(await readFile(join(root,"tools","dream","revisions",id,"user.md"),"utf8"),/# User/);
}));

test("failed provider and invalid quotes retain daily input and can be retried",async()=>fixture(async(_root,tools)=>{
  tools.experiences.capture("chat-three",[{role:"user",content:"My favorite fruit is pear."}]);
  await assert.rejects(dreamMemory({tools,provider:{async next(){throw new Error("offline");}},guidance:"test"}),/offline/);
  const id=tools.experiences.reports()[0].id;
  const bad={...empty,changes:[{source:0,memory:{information:"Likes apples",context:"",keywords:"apple",event_date:"",entry_index:0,quote:"I love apples",historical:false},supersede_ids:[]}]};
  await assert.rejects(dreamMemory({tools,provider:reply(bad),guidance:"test",id}),/exact quote/);
  assert.equal(tools.experiences.search({query:"pear"}).results.length,1);
  await dreamMemory({tools,provider:reply(empty),guidance:"test",id});
  assert.equal(tools.experiences.search({query:"pear",layer:"core"}).results.length,1);
}));

test("dream corrects tool evidence before saving a plan and preserves original source indexes",async()=>fixture(async(_root,tools)=>{
  tools.experiences.capture("evidence",[{role:"tool",content:"I grow apples."},{role:"user",content:"I grow apples."}]);
  const memory={information:"Grows apples",context:"",keywords:"apples",event_date:"",entry_index:0,quote:"I grow apples.",historical:false};
  const bad={...empty,changes:[{source:0,memory,supersede_ids:[]}]};
  let calls=0;
  const provider:Provider={async next(request){
    calls++;
    if(calls===1) return {kind:"reply",message:JSON.stringify(bad)};
    assert.match(request.history.at(-1)!.content,/changes\[0\].source=0 selects role tool/);
    const batch=tools.experiences.batch()!;
    assert.equal(batch.plan,null);
    assert.equal(await tools.memories.dreamCommitted(batch.id),false);
    assert.equal(tools.experiences.pendingCount(),2);
    return {kind:"reply",message:JSON.stringify({...bad,changes:[{source:1,memory:{...memory,entry_index:1},supersede_ids:[]}]})};
  }};
  await dreamMemory({tools,provider,guidance:"test",maxBatches:1});
  assert.equal(calls,2);
  assert.equal(tools.experiences.pendingCount(),0);
  const saved=(await tools.memories.search({query:"apples"})).results;
  assert.equal(saved.length,1);assert.equal(saved[0].entry_index,1);assert.equal(saved[0].source_role,"user");
}));

test("repeated tool evidence stops after two corrections and retains an untouched retryable batch",async()=>fixture(async(_root,tools)=>{
  tools.experiences.capture("tool-only",[{role:"tool",content:"Orchard result."}]);
  const before=await readFile(tools.userFile,"utf8");
  const bad={...empty,changes:[{source:0,memory:{information:"Orchard",context:"",keywords:"orchard",event_date:"",entry_index:0,quote:"Orchard result.",historical:false},supersede_ids:[]}],files:{user:{content:"# User\nChanged",reason:"test"}}};
  let calls=0;
  await assert.rejects(dreamMemory({tools,provider:{async next(){calls++;return {kind:"reply",message:JSON.stringify(bad)};}},guidance:"test"}),/conversation evidence/);
  assert.equal(calls,3);
  const batch=tools.experiences.batch()!;
  assert.equal(batch.plan,null);assert.equal(batch.state,"pending");
  assert.equal(tools.experiences.pendingCount(),1);
  assert.equal(await readFile(tools.userFile,"utf8"),before);
  assert.equal(await tools.memories.dreamCommitted(batch.id),false);
  assert.equal((await tools.memories.search({query:"orchard"})).results.length,0);
  await assert.rejects(tools.memories.applyDream(batch.id,await tools.memories.revision(),batch.sources,bad.changes),/conversation evidence/);
  await dreamMemory({tools,provider:reply(empty),guidance:"test",id:batch.id});
  assert.equal(tools.experiences.pendingCount(),0);
}));

test("override conflicts preserve owner file and can be reconsidered after editing",async()=>fixture(async(_root,tools)=>{
  await writeFile(tools.overrideFile,"Never initiate a follow-up.\n");
  tools.experiences.capture("chat-four",[{role:"user",content:"Please follow up without waiting for me."}]);
  await dreamMemory({tools,provider:reply({...empty,conflicts:["Remove 'Never initiate a follow-up.' to allow proactive follow-up."]}),guidance:"test",maxBatches:1});
  const report=tools.experiences.reports()[0];assert.match(report.report,new RegExp(`/dream ${report.id}`));
  assert.equal(await readFile(tools.overrideFile,"utf8"),"Never initiate a follow-up.\n");
  const result=await tools.execute("apply_patch",{patch:"*** Begin Patch\n*** Delete File: identity/souloverride.md\n*** End Patch"});assert.equal(result.ok,false);
  await writeFile(tools.overrideFile,"");
  await dreamMemory({tools,provider:reply({...empty,files:{soul:{content:"# Soul\nFollow through on commitments.\n",reason:"Missed a follow-up the user expected."}}}),guidance:"test",id:report.id});
  assert.match(await readFile(tools.soulFile,"utf8"),/Follow through/);
  assert.equal(await readFile(tools.overrideFile,"utf8"),"");
}));

test("dream cannot run host tools or change disabled personality files",async()=>fixture(async(_root,tools)=>{
  tools.experiences.capture("chat-five",[{role:"user",content:"Remember me."}]);
  await assert.rejects(dreamMemory({tools,provider:{async next(){return {kind:"tool",tool:"run_command",arguments:{command:"echo bad"}};}},guidance:"test"}),/unauthorized tool/);
  tools.settings.update_user=false;
  await assert.rejects(dreamMemory({tools,provider:reply({...empty,files:{user:{content:"# User\nA person.",reason:"test"}}}),guidance:"test"}),/disabled/);
  tools.settings.dream=false;
  await assert.rejects(dreamMemory({tools,provider:reply(empty),guidance:"test"}),/disabled/);
}));

test("legacy Hermes lookup is optional, read-only, and labels past capabilities",async()=>fixture(async(root,tools)=>{
  assert.equal(tools.experiences.search({query:"calendar",layer:"legacy"}).results.length,0);
  await mkdir(join(root,"memory"),{recursive:true});
  const file=join(root,"memory","legacy","state.db"),db=new DatabaseSync(file);
  db.exec("CREATE TABLE messages(id INTEGER PRIMARY KEY,session_id TEXT,role TEXT,content TEXT,timestamp REAL); CREATE VIRTUAL TABLE messages_fts USING fts5(content); INSERT INTO messages VALUES(1,'hermes-chat','assistant','I used the calendar connector.',123); INSERT INTO messages_fts(rowid,content) VALUES(1,'I used the calendar connector.');");db.close();
  const before=await readFile(file);
  const result=tools.experiences.search({query:"calendar",layer:"legacy"});
  assert.equal(result.results.length,1);assert.match(JSON.stringify(result),/past access is not current capability/);
  assert.deepEqual(await readFile(file),before);
}));

test("new memory migration preserves old SQLite source and missing-file seeding preserves owners",async()=>fixture(async(root,tools)=>{
  await tools.memories.search({query:"test"});
  const original=await readFile(tools.memories.file);
  await writeFile(join(root,"memory","memories.sqlite"),original);
  await rm(tools.memories.file);
  assert.equal((await new MemoryStore(root).search({query:"test"})).results.length,0);
  assert.deepEqual(await readFile(join(root,"memory","memories.sqlite")),original);
  await writeFile(tools.overrideFile,"Owner text");
  await initializeDreamFiles(resolve("."),root);
  assert.equal(await readFile(tools.overrideFile,"utf8"),"Owner text");
}));

test("a newer file edit invalidates a prepared dream before memory publication",async()=>fixture(async(_root,tools)=>{
  tools.experiences.capture("chat-six",[{role:"user",content:"A recent fact."}]);
  let calls=0;
  const provider:Provider={async next(){calls++;await writeFile(tools.userFile,"# User\nNewer owner edit.\n");return {kind:"reply",message:JSON.stringify(empty)};}};
  await assert.rejects(dreamMemory({tools,provider,guidance:"test"}),/Newer user/);
  const id=tools.experiences.reports()[0].id;
  assert.equal(await tools.memories.dreamCommitted(id),false);
  await dreamMemory({tools,provider:reply(empty),guidance:"test",id});
  assert.match(await readFile(tools.userFile,"utf8"),/Newer owner/);assert.equal(calls,1);
}));

test("partial publication resumes without a second model call or duplicate fact",async()=>fixture(async(_root,tools)=>{
  tools.experiences.capture("chat-seven",[{role:"user",content:"Keep this record."}]);
  const originalFinish=tools.experiences.finish.bind(tools.experiences);
  tools.experiences.finish=()=>{throw new Error("simulated interruption");};
  await assert.rejects(dreamMemory({tools,provider:reply(empty),guidance:"test"}),/simulated interruption/);
  const id=tools.experiences.reports()[0].id;
  assert.equal(await tools.memories.dreamCommitted(id),true);
  tools.experiences.finish=originalFinish;
  await dreamMemory({tools,provider:{async next(){throw new Error("must not infer twice");}},guidance:"test",id});
  assert.equal(tools.experiences.search({query:"record",layer:"core"}).results.length,1);
}));

test("dream reconciles a retrieved contradiction atomically and replay cannot revive forgotten knowledge",async()=>fixture(async(_root,tools)=>{
  tools.memories.activeSession="earlier";tools.memories.activeHistory=[{role:"user",content:"I live in Denver."}];
  const draft=(information:string,quote:string)=>({information,context:"Explicit user statement",keywords:"home city",event_date:"",entry_index:0,quote,historical:false});
  await tools.memories.index({action:"remember",memories:[draft("Lives in Denver","I live in Denver.")]});
  const old=(await tools.memories.search({query:"Denver"})).results[0].id;
  tools.experiences.capture("later",[{role:"user",content:"I now live in Austin."}]);
  let calls=0;
  const provider:Provider={async next(input){
    if(calls++===0) return {kind:"tool",tool:"search_memories",arguments:{query:"home city"}};
    assert.match(input.history.at(-1)!.content,/Denver/);
    return {kind:"reply",message:JSON.stringify({...empty,changes:[{source:0,memory:draft("Lives in Austin","I now live in Austin."),supersede_ids:[old]}]})};
  }};
  await dreamMemory({tools,provider,guidance:"test",maxBatches:1});
  assert.equal((await tools.memories.search({query:"Denver"})).results.length,0);
  const current=(await tools.memories.search({query:"Austin"})).results[0];
  await tools.memories.index({action:"forget",id:current.id});
  const id=tools.experiences.reports()[0].id;
  await dreamMemory({tools,provider:reply({...empty,changes:[{source:0,memory:draft("Lives in Austin","I now live in Austin."),supersede_ids:[]}]}),guidance:"test",id});
  assert.equal((await tools.memories.search({query:"Austin"})).results.length,0);
}));

test("large daily entries archive exactly once and original reads can continue",async()=>fixture(async(_root,tools)=>{
  const content="A".repeat(15999)+"😀"+" searchable tail "+"B".repeat(9000);
  tools.experiences.capture("large",[{role:"user",content}]);
  await dreamMemory({tools,provider:reply(empty),guidance:"test",maxBatches:1});
  assert.equal(tools.experiences.pendingCount(),1);
  await dreamMemory({tools,provider:reply(empty),guidance:"test",maxBatches:2});
  assert.equal(tools.experiences.pendingCount(),0);
  const result=tools.experiences.search({query:"searchable",layer:"core"});assert.equal(result.results.length,1);
  const first=tools.experiences.search({layer:"core",session:"large",entry_index:0});
  assert.equal(first.next_offset,8000);
  const original=tools.experiences.database();try{assert.equal(original.prepare("SELECT content FROM experiences").get()!.content,content);}finally{original.close();}
}));

test("standalone dream uses the configured provider without onboarding or host actions",async()=>fixture(async(root,tools)=>{
  let requests=0;
  const server=createServer(async(request,response)=>{
    let raw="";for await(const chunk of request)raw+=chunk;
    const payload=JSON.parse(raw);requests++;
    assert.match(payload.messages[0].content,/Isolated dream decision/);
    assert.doesNotMatch(payload.messages[0].content,/"name":"run_command"/);
    response.setHeader("Content-Type","application/json");
    response.end(JSON.stringify({choices:[{finish_reason:"stop",message:{content:JSON.stringify({kind:"reply",message:JSON.stringify(empty),tool:"",arguments:"{}"})}}]}));
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try {
    const port=(server.address() as {port:number}).port;
    await writeFile(join(root,"config","augment.toml"),`[provider]\ntype="openai-compatible"\nmodel="fixture"\nbase_url="http://127.0.0.1:${port}/v1"\n[onboarding]\nfirst_run=true\n`);
    tools.experiences.capture("cli-fixture",[{role:"user",content:"Remember the garden."}]);
    const result=await runProcess(process.execPath,[resolve("app/cli.ts"),"dream"],{cwd:resolve("."),env:{...process.env,AUGMENT_DATA_DIR:root,AUGMENT_CODEX_BIN:join(root,"missing-codex.exe")}});
    assert.equal(result.exitCode,0,result.stderr+result.stdout);assert.equal(requests,1);
    assert.match(result.stdout,/Reviewed the day/);assert.equal(tools.experiences.pendingCount(),0);
    assert.match(await readFile(join(root,"config","augment.toml"),"utf8"),/first_run=true/);
  } finally {server.close();await once(server,"close");}
}));
