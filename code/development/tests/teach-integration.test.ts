import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TeachStore, exportTopic } from "../../mods/teach-agent/tools/teach-agent/store.ts";
import { createDocument, readDocument } from "../../mods/cortex/store.ts";
import { A2AClient } from "../../mods/a2a/tools/a2a/client.ts";
import { A2AService } from "../../mods/a2a/service.ts";
import type { A2AConfig } from "../../mods/a2a/tools/a2a/config.ts";
import { Skills } from "../../app/skills.ts";
import { spawnSync } from "node:child_process";
const root=()=>{const r=mkdtempSync(join(tmpdir(),"teach-wire-"));mkdirSync(join(r,"config"));writeFileSync(join(r,"config/teach.toml"),"enabled = true\n");writeFileSync(join(r,"config/cortex.toml"),"enabled = true\n");return r;};
const lesson="# Lantern\nPrerequisites: task_write and task_read. No shell or extra privileges.\nProcedure: create result.txt containing Amber Finch, then read it back.\nVerification: exact readback Amber Finch.\nTroubleshooting: existing file means stop, do not overwrite.\n";
const req={platforms:[],tools:["task_write","task_read"]};
test("empty destination replacement retains revision recovery",()=>{
 const t=root(),r=root();createDocument(t,"Lesson.md",lesson);createDocument(r,"Lesson.md","");const s=new TeachStore(r);
 try{s.permit("Teacher","empty",["Lesson.md"],"Demonstrate safely.");const out=s.receive("Teacher",{action:"import",id:"empty",bundle:exportTopic(t,["Lesson.md"],req)},()=>"task");assert.equal(out.phase,"copied");assert.equal(readDocument(r,"Lesson.md").content,lesson);}finally{s.close();}
});
test("HTTP authenticated teaching imports exact scope, executes real restricted files, dedups and survives restart",async()=>{
 const t=root(),r=root();createDocument(t,"Lesson.md",lesson);createDocument(r,"Unrelated.md","PRIVATE-UNRELATED-SENTINEL");
 const receiver:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:false,agent_id:"Recipient",bind_host:"127.0.0.1",bind_port:9945,incoming_policy:"isolated_while_interactive",max_workers:1,peers:{Teacher:{agent_id:"Teacher",url:"http://127.0.0.1:9946/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_OUT",inbound_credential_env:"AUGMENT_A2A_IN",channels:[]}},channels:{}};
 const env={AUGMENT_A2A_IN:"synthetic-inbound-token",AUGMENT_A2A_OUT:"synthetic-outbound-token"};let decisions=0;
 const factory=()=>({async next(input:any){
  decisions++;assert.ok(!JSON.stringify(input).includes("PRIVATE-UNRELATED-SENTINEL"));assert.deepEqual(input.tools.map((x:any)=>x.name),["task_read","task_write","load-skill"]);
  const doc=JSON.parse(input.history[0].content).documents[0];assert.equal(doc.content,lesson);
  const tools=input.history.filter((e:any)=>e.role==="tool");if(!tools.length)return {kind:"tool" as const,tool:"load-skill",arguments:{name:"a2a-task-use"}};
  if(tools.length===1)return {kind:"tool" as const,tool:"task_write",arguments:{name:"result.txt",text:"Amber Finch"}};
  if(tools.length===2)return {kind:"tool" as const,tool:"task_read",arguments:{name:"result.txt"}};
  assert.equal(JSON.parse(tools.at(-1).content).text,"Amber Finch");return {kind:"reply" as const,message:"Demonstrated exact write/readback Amber Finch."};
 }});
 let service=new A2AService(r,receiver,factory,env);let url=await service.server.listen(0);
 const outgoing:A2AConfig={...receiver,agent_id:"Teacher",inbound_enabled:false,peers:{Recipient:{...receiver.peers.Teacher,agent_id:"Recipient",url,credential_env:"AUGMENT_A2A_IN"}}};
 let client=new A2AClient(t,outgoing,env);
 try{
  assert.equal((await fetch(url+"teach",{method:"POST",body:"{}"})).status,401);
  await assert.rejects(()=>client.teach("Recipient",{action:"inspect",id:"wire"}));
  const permits=new TeachStore(r);permits.permit("Teacher","wire",["Lesson.md"],"Follow Lesson.md and create/read result.txt; report exact contents.");permits.permit("Teacher","bad",["Lesson.md"],"Demonstrate.");permits.close();
  const cap:any=await client.teach("Recipient",{action:"inspect",id:"wire"});assert.equal(cap.platform,process.platform);assert.equal(cap.documents.length,1);
  const bundle=exportTopic(t,["Lesson.md"],req),input={action:"import" as const,id:"wire",bundle};
  const copies:any[]=await Promise.all([client.teach("Recipient",input),client.teach("Recipient",input)]);assert.ok(copies.every(c=>["copied","permitted"].includes(c.phase)));assert.equal(service.server.store.list("Teacher").length,1);
  await service.step();const status:any=await client.teach("Recipient",{action:"status",id:"wire"});assert.equal(status.demonstration.state,"TASK_STATE_COMPLETED");assert.equal(status.documents[0].content,lesson);
  assert.equal(readFileSync(join(r,"workspace/a2a",status.taskId,"result.txt"),"utf8"),"Amber Finch");
  const evidence=service.server.store.taskHistory("Teacher",status.taskId);assert.ok(evidence.some(e=>e.role==="tool"&&e.content.includes("Amber Finch")));
  const before=decisions;client.close();await service.close();service=new A2AService(r,receiver,factory,env);url=await service.server.listen(0);outgoing.peers.Recipient.url=url;client=new A2AClient(t,outgoing,env);
  const again:any=await client.teach("Recipient",input);assert.equal(again.taskId,status.taskId);await service.step();assert.equal(decisions,before);assert.equal(service.server.store.list("Teacher").length,1);
  const bad=structuredClone(bundle);bad.requirements.tools=["run-command"];const denied:any=await client.teach("Recipient",{action:"import",id:"bad",bundle:bad});assert.equal(denied.phase,"incompatible");assert.deepEqual(denied.missing_tools,["run-command"]);
  const retained:any=await client.teach("Recipient",{action:"status",id:"bad"});assert.equal(retained.phase,"incompatible");assert.deepEqual(retained.missing_tools,["run-command"]);
  assert.equal(service.server.store.list("Teacher").length,1);assert.equal(readDocument(r,"Unrelated.md").content,"PRIVATE-UNRELATED-SENTINEL");
  writeFileSync(join(r,"config/mods.toml"),'[mods]\nteach-agent = false\ncortex = true\n');
  assert.ok(await client.teach("Recipient",{action:"status",id:"wire"}),"pending disable waits for restart");client.close();await service.close();service=new A2AService(r,receiver,factory,env);url=await service.server.listen(0);outgoing.peers.Recipient.url=url;client=new A2AClient(t,outgoing,env);await assert.rejects(()=>client.teach("Recipient",{action:"status",id:"wire"}));
 }finally{client.close();await service.close();}
});
test("ordinary teaching skill catalog discovery and actual loading",async()=>{
 const r=root(),library=join(r,"skills");
 const {mkdirSync,readFileSync}=await import('node:fs');
 mkdirSync(join(library,"augment-teach"),{recursive:true});
 writeFileSync(join(library,"augment-teach/SKILL.md"),readFileSync(new URL("../../mods/teach-agent/skills/augment-teach/SKILL.md",import.meta.url)));
 writeFileSync(join(library,".shipped-guides.json"),JSON.stringify(["augment-teach"]));
 const skills=new Skills(library,join(r,"revisions")),catalog=await skills.catalog();
 assert.ok(catalog.find(s=>s.name==="augment-teach"&&/teach/i.test(s.description)));
 assert.match((await skills.load("augment-teach")).content,/newer edits/);
});

test("disabled teaching is not imported by the A2A service",()=>{
 const r=root();writeFileSync(join(r,"config/teach.toml"),"enabled = false\n");
 const serverUrl=new URL("../../mods/a2a/tools/a2a/server.ts",import.meta.url).href;
 const script=`import {registerHooks} from 'node:module';registerHooks({load(url,c,next){if(url.endsWith('/tools/teach-agent/store.ts'))throw Error('Disabled teaching imported');return next(url,c);}});const {A2AServer}=await import(${JSON.stringify(serverUrl)});const server=new A2AServer(${JSON.stringify(r)},{enabled:true,inbound_enabled:true,backchatter_enabled:false,agent_id:'Recipient',bind_host:'127.0.0.1',bind_port:9945,incoming_policy:'isolated_while_interactive',max_workers:1,peers:{Teacher:{agent_id:'Teacher',url:'http://127.0.0.1:9946/',protocol_version:'1.0',credential_env:'AUGMENT_A2A_OUT',inbound_credential_env:'AUGMENT_A2A_IN',channels:[]}},channels:{}},{AUGMENT_A2A_IN:'synthetic-disabled-token'});try{const url=await server.listen(0);const response=await fetch(url+'teach',{method:'POST',headers:{authorization:'Bearer synthetic-disabled-token','a2a-version':'1.0'},body:JSON.stringify({action:'inspect',id:'disabled'})});if(response.status!==400)throw Error('Disabled route accepted');}finally{await server.close();}`;
 const result=spawnSync(process.execPath,["--input-type=module","-e",script],{encoding:"utf8",timeout:15000});assert.equal(result.status,0,result.stderr);
});
