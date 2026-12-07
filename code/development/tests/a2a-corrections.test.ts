import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {stringify} from "smol-toml";
import {a2aFixture} from "./a2a-fixture.ts";
import {A2AClient} from "../../mods/a2a/tools/a2a/client.ts";
import {A2AStore} from "../../mods/a2a/tools/a2a/store.ts";
import {ServiceLock} from "../../app/a2a-session-gate.ts";
import type {A2AConfig} from "../../mods/a2a/tools/a2a/config.ts";
import {A2AService} from "../../mods/a2a/service.ts";
import {Role} from "../../mods/a2a/dependencies/a2a.ts";
import {Backchatter} from "../../mods/a2a/tools/a2a/backchatter.ts";
import {journalView} from "../../mods/a2a/backchatter-cli.ts";
import {DatabaseSync} from "node:sqlite";

const run=promisify(execFile);
const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{Trip:{agent_id:"Trip",url:"http://127.0.0.1:9934/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_FIXTURE_OUT",inbound_credential_env:"AUGMENT_A2A_FIXTURE_IN",channels:["operations"]}},channels:{operations:{members:["Augment","Trip"]}}};
function saveConfig(root:string,c=config){mkdirSync(join(root,"config"),{recursive:true});writeFileSync(join(root,"config","a2a.toml"),stringify(c));}
function cli(root:string,args:string[]){return run(process.execPath,[new URL("../../app/cli.ts",import.meta.url).pathname,"a2a-reconcile",...args],{env:{...process.env,AUGMENT_DATA_DIR:root,AUGMENT_A2A_FIXTURE_OUT:"fixture-outbound-token"},timeout:10000});}

test("owner CLI reconciles a lost receipt with authenticated matching message evidence, never SendMessage replay",async()=>{
 const f=a2aFixture();let sends=0,gets=0;let messageId="",text="";
 const server=createServer(async(req,res)=>{
  const url=`http://127.0.0.1:${(server.address() as {port:number}).port}/`;
  if(req.method==="GET"){res.end(JSON.stringify({name:"Trip",version:"fixture",supportedInterfaces:[{url:url+"rpc",protocolVersion:"1.0",protocolBinding:"JSONRPC"}],capabilities:{},defaultInputModes:["text/plain"],defaultOutputModes:["text/plain"]}));return;}
  assert.equal(req.headers.authorization,"Bearer fixture-outbound-token");let body="";for await(const chunk of req)body+=chunk;
  const rpc=JSON.parse(body);
  if(rpc.method==="SendMessage"){sends++;messageId=rpc.params.message.messageId;text=rpc.params.message.parts[0].text;req.socket.destroy();return;}
  assert.equal(rpc.method,"GetTask");gets++;
  const task={id:rpc.params.id,contextId:"verified-context",status:{state:"TASK_STATE_SUBMITTED"},history:[{messageId:rpc.params.id==="verified-task"?messageId:"different-message",taskId:rpc.params.id,contextId:"verified-context",role:"ROLE_USER",parts:[{text}]}],artifacts:[]};
  res.end(JSON.stringify({jsonrpc:"2.0",id:rpc.id,result:task}));
 });
 server.listen(0,"127.0.0.1");await once(server,"listening");
 const c=structuredClone(config);c.peers.Trip.url=`http://127.0.0.1:${(server.address() as {port:number}).port}/`;saveConfig(f.roots[0],c);
 const client=new A2AClient(f.roots[0],c,{AUGMENT_A2A_FIXTURE_OUT:"fixture-outbound-token"});
 try {
  assert.equal((await client.send("Trip",{messageId:"lost-message",text:"Harmless request"})).delivery,"outcome_unknown");
  await assert.rejects(client.get("Trip","verified-task"),/owned/);
  await assert.rejects(cli(f.roots[0],["outbound","Trip","lost-message","wrong-task","Owner inspected receipt"]));
  await assert.rejects(client.get("Trip","wrong-task"),/owned/);
  await assert.rejects(cli(f.roots[0],["outbound","Trip","lost-message","verified-task",""]));
  const result=await cli(f.roots[0],["outbound","Trip","lost-message","verified-task","Owner inspected destination admission"]);
  assert.match(result.stdout,/received/);
  const receipt=await client.send("Trip",{messageId:"lost-message",text:"Harmless request"});
  assert.equal(receipt.delivery,"received");assert.equal(receipt.taskId,"verified-task");assert.equal(receipt.contextId,"verified-context");
  assert.equal((await client.get("Trip","verified-task")).id,"verified-task");assert.equal(sends,1);assert.ok(gets>=3);
  const reopened=new A2AClient(f.roots[0],c,{AUGMENT_A2A_FIXTURE_OUT:"fixture-outbound-token"});
  try{assert.equal((await reopened.send("Trip",{messageId:"lost-message",text:"Harmless request"})).delivery,"received");}finally{reopened.close();}
 }finally{client.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));f.cleanup();}
});

test("inbound owner reconciliation is exclusive, evidence-required and terminal-only without replay",async()=>{
 const f=a2aFixture();saveConfig(f.roots[0]);let store=new A2AStore(f.roots[0],"Augment");
 try {
  const task=store.admitStandard("Trip",{id:"interrupted",text:"Harmless fixture"});store.claimNext();store.recoverInFlight();
  await assert.rejects(cli(f.roots[0],["inbound",task.id,"TASK_STATE_SUBMITTED","Do not replay"]));
  await assert.rejects(cli(f.roots[0],["inbound",task.id,"TASK_STATE_FAILED",""]));
  const lock=new ServiceLock(f.roots[0]);try{await assert.rejects(cli(f.roots[0],["inbound",task.id,"TASK_STATE_FAILED","Inspected external effects"]));}finally{lock.close();}
  assert.equal(store.get("Trip",task.id).reconciliation,"uncertain");
  const result=await cli(f.roots[0],["inbound",task.id,"TASK_STATE_FAILED","Inspected external effects; no replay"]);assert.match(result.stdout,/TASK_STATE_FAILED/);
  store.close();store=new A2AStore(f.roots[0],"Augment");
  assert.equal(store.get("Trip",task.id).reconciliation,"clear");assert.equal(store.get("Trip",task.id).evidence,"Inspected external effects; no replay");assert.equal(store.claimNext(),undefined);
 }finally{store.close();f.cleanup();}
});

test("continuation after restart sees its prior response and completed file evidence; owned wire history retains agent roles",async()=>{
 const f=a2aFixture();let actions=0,resumed=0;
 const env={AUGMENT_A2A_FIXTURE_IN:"fixture-inbound-token",AUGMENT_A2A_FIXTURE_OUT:"fixture-outbound-token"};
 let service=new A2AService(f.roots[0],config,()=>({async next(){return actions++===0?{kind:"tool",tool:"load-skill",arguments:{name:"a2a-task-use"}}:actions===2?{kind:"tool",tool:"task_write",arguments:{name:"created-once.txt",text:"Harmless durable evidence"}}:{kind:"tool",tool:"denied",arguments:{}};}}),env);
 let url=await service.server.listen(0);
 const c:A2AConfig={...config,agent_id:"Trip",peers:{Augment:{...config.peers.Trip,agent_id:"Augment",url,credential_env:"AUGMENT_A2A_FIXTURE_IN",inbound_credential_env:"AUGMENT_A2A_FIXTURE_OUT"}}};
 const client=new A2AClient(f.roots[1],c,env);
 try {
  const receipt=await client.send("Augment",{messageId:"first-input",text:"Create the fixture, then ask for continuation."});await service.step();
  const prior="Decision budget exhausted; explicit continuation required.";
  assert.equal(service.server.store.result("Trip",receipt.taskId!),prior);assert.equal(actions,16);
  await service.close();
  service=new A2AService(f.roots[0],config,()=>({async next(input){
   resumed++;assert.ok(input.history.some(e=>e.role==="assistant"&&e.content===prior),"prior agent response retained");
   assert.ok(input.history.some(e=>e.role==="assistant"&&e.content.includes("created-once.txt")),"completed file action retained");
   assert.ok(input.history.some(e=>e.role==="tool"&&e.content==='{"ok":true}'),"successful file evidence retained");
   assert.equal(input.history.at(-1)?.content,"Continue without repeating the write.");
   return {kind:"reply",message:"FINAL_RESPONSE_SENTINEL"};
  }}),env);
  url=await service.server.listen(0);c.peers.Augment.url=url;
  const continued=new A2AClient(f.roots[1],c,env);
  try {
   await continued.send("Augment",{messageId:"continuation-input",text:"Continue without repeating the write.",taskId:receipt.taskId,contextId:receipt.contextId});await service.step();
   assert.equal(service.server.store.result("Trip",receipt.taskId!),"FINAL_RESPONSE_SENTINEL");assert.equal(resumed,1);assert.equal(actions,16);
   const task=await continued.get("Augment",receipt.taskId!);
   assert.ok(task.history.some(m=>m.role===Role.ROLE_AGENT&&m.parts.some(p=>p.content?.$case==="text"&&p.content.value===prior)));
   assert.ok(task.history.some(m=>m.role===Role.ROLE_USER&&m.messageId==="continuation-input"));
   assert.ok(task.history.some(m=>m.role===Role.ROLE_AGENT&&m.parts.some(p=>p.content?.$case==="text"&&p.content.value==="FINAL_RESPONSE_SENTINEL")));
   await assert.rejects(async()=>service.server.store.taskHistory("Voss",receipt.taskId!));
  }finally{continued.close();}
 }finally{client.close();await service.close();f.cleanup();}
});

test("offline viewer shows every member, last successful contact, unknown connectivity and persistent gaps across restart",()=>{
 const f=a2aFixture();const channels={operations:{members:["Augment","Trip","Voss"]}};
 let journal=new Backchatter(f.roots[0],"Augment",channels);const origin=new Backchatter(f.roots[1],"Trip",channels);
 try {
  let view=journalView(f.roots[0],{limit:10});assert.match(view,/Trip:.*not contacted/);assert.match(view,/Voss:.*not contacted/);
  const first=origin.publish({channel:"operations",recipient:"Augment",conversation:"fixture",kind:"notice",text:"@Augment First.",responseRequired:false});
  const second=origin.publish({channel:"operations",recipient:"Augment",conversation:"fixture",kind:"notice",text:"@Augment Second.",responseRequired:false});
  journal.importBatch("Trip",{events:[second],through:2});view=journalView(f.roots[0],{limit:10});
  assert.match(view,/Trip:.*connectivity unknown.*last observed connected.*last successful sync \d{4}-/);assert.match(view,/GAP/);
  journal.close();journal=new Backchatter(f.roots[0],"Augment",channels);
  view=journalView(f.roots[0],{limit:10});assert.match(view,/Trip:.*connectivity unknown.*last observed connected/);assert.match(view,/Voss:.*not contacted/);
  journal.disconnected("Trip");view=journalView(f.roots[0],{limit:10});assert.match(view,/Trip:.*last observed disconnected.*last successful sync \d{4}-/);
  journal.importOrigin("Trip",[first,second]);view=journalView(f.roots[0],{limit:10});assert.doesNotMatch(view,/GAP/);
 }finally{journal.close();origin.close();f.cleanup();}
});

test("viewer uses current configured members even before the first journal exists",()=>{
 const f=a2aFixture();const c=structuredClone(config);c.peers.Voss={...c.peers.Trip,agent_id:"Voss",url:"http://127.0.0.1:9936/"};c.channels.operations.members.push("Voss");saveConfig(f.roots[0],c);
 try{const view=journalView(f.roots[0],{limit:10});assert.match(view,/No local Backchatter journal/);assert.match(view,/Trip:.*not contacted/);assert.match(view,/Voss:.*not contacted/);}finally{f.cleanup();}
});

test("reprojecting retained observations cannot invent a fresh successful sync",()=>{
 const f=a2aFixture();const journal=new Backchatter(f.roots[0],"Augment",config.channels),origin=new Backchatter(f.roots[1],"Trip",config.channels);
 try {
  const event=origin.publish({channel:"operations",recipient:"Augment",conversation:"fixture",kind:"notice",text:"@Augment Retained observation.",responseRequired:false});
  journal.importBatch("Trip",{events:[event],through:1});
  const db=new DatabaseSync(join(f.roots[0],"data/a2a","backchatter.db"));try{db.prepare("UPDATE sync SET last_success=? WHERE origin='Trip'").run("2001-01-01T00:00:00.000Z");}finally{db.close();}
  journal.importOrigin("Trip",[event]);assert.match(journalView(f.roots[0],{limit:10}),/last successful sync 2001-01-01T00:00:00.000Z/);
 }finally{journal.close();origin.close();f.cleanup();}
});
