import { test } from "node:test";
import assert from "node:assert/strict";
import { A2AServer } from "../../mods/a2a/tools/a2a/server.ts";
import { A2AClient } from "../../mods/a2a/tools/a2a/client.ts";
import { a2aFixture } from "./a2a-fixture.ts";
import type { A2AConfig } from "../../mods/a2a/tools/a2a/config.ts";
import { TaskState } from "../../mods/a2a/dependencies/a2a.ts";
import {envelope} from "./a2a-fixture.ts";
import {A2AService} from "../../mods/a2a/service.ts";
import {validateEvent} from "../../mods/a2a/tools/a2a/events.ts";

test("shared projection rejection leaves no admitted work and permits service restart",async()=>{
 const f=await fixture();
 try {
  const e=envelope({message_id:"gap-rejected",origin_sequence:10001,channel_id:"operations"});
  const result=await(await rpc(f.url,"test-trip-secret","SendMessage",{message:{messageId:e.message_id,role:"ROLE_USER",parts:[{text:"Harmless request"}],extensions:["urn:augment:backchatter:v1"],metadata:{backchatter:e}},configuration:{returnImmediately:true}})).json();
  assert.ok(result.error);
  assert.equal(f.server.store.list("Trip").length,0,"rejected projection must not commit a runnable task");
  assert.equal(f.server.journal!.records().length,0);
  await f.server.close();
  const c=serverConfig();c.peers.Trip.inbound_credential_env="AUGMENT_A2A_FROM_TRIP_TOKEN";
  const restarted=new A2AService(f.roots[0],c,()=>({async next(){return {kind:"reply",message:"Fixture complete."};}}),f.env);
  try{await restarted.server.listen(0);assert.equal(restarted.server.store.claimNext(),undefined);}finally{await restarted.close();}
 }finally{await f.done();}
});

test("valid committed projection recovers after interruption and repeated restart without duplicate notices",async()=>{
 const f=await fixture();
 try {
  const e=validateEvent(envelope({message_id:"projection-retry",channel_id:"operations"}),{authenticatedPeerId:"Trip",localAgentId:"Augment",route:"direct"});
  const task=f.server.store.admitStandard("Trip",{id:e.message_id,text:"Harmless request",publicEvent:e});
  assert.equal(f.server.journal!.records().length,0);await f.server.close();
  for(let n=0;n<2;n++){
   const c=serverConfig();c.peers.Trip.inbound_credential_env="AUGMENT_A2A_FROM_TRIP_TOKEN";
   const restarted=new A2AService(f.roots[0],c,()=>({async next(){return {kind:"reply",message:"Fixture complete."};}}),f.env);
   try{await restarted.server.listen(0);assert.equal(restarted.server.store.get("Trip",task.id).state,"TASK_STATE_SUBMITTED");assert.equal(restarted.server.journal!.records().length,2);}finally{await restarted.close();}
  }
 }finally{await f.done();}
});
test("shared conflict never admits work, public correlation retains budget, cancellation projects terminal notice",async()=>{const f=await fixture();try{
 const send=async(id:string,seq:number)=>{const e=envelope({message_id:id,origin_sequence:seq,conversation_id:"public-correlation",channel_id:"operations"});return (await(await rpc(f.url,"test-trip-secret","SendMessage",{message:{messageId:id,role:"ROLE_USER",parts:[{text:"Harmless fixture"}],extensions:["urn:augment:backchatter:v1"],metadata:{backchatter:e}},configuration:{returnImmediately:true}})).json());};
 const first=await send("shared-first",1);assert.ok(first.result?.task?.id);
 const conflict=await send("shared-conflict",1);assert.ok(conflict.error);assert.equal(f.server.store.list("Trip").length,1);
 for(let n=2;n<=8;n++)assert.ok((await send(`shared-${n}`,n)).result?.task?.id);
 assert.ok((await send("shared-ninth",9)).error);assert.equal(new Set(f.server.store.list("Trip").map(t=>t.contextId)).size,1);
 await rpc(f.url,"test-trip-secret","CancelTask",{id:first.result.task.id});
 assert.equal(f.server.journal!.records().filter(e=>e.kind==="result"&&e.task_id===first.result.task.id).length,1);
 }finally{await f.done();}});

export function serverConfig():A2AConfig {return {enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{Trip:{agent_id:"Trip",url:"http://127.0.0.1:9934/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_TRIP_TOKEN",channels:["operations"]},Voss:{agent_id:"Voss",url:"http://127.0.0.1:9932/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_VOSS_TOKEN",channels:["operations"]}},channels:{operations:{members:["Augment","Trip","Voss"]}}};}
async function fixture(){const f=a2aFixture();const config=serverConfig();
 config.peers.Trip.inbound_credential_env="AUGMENT_A2A_FROM_TRIP_TOKEN";config.peers.Voss.inbound_credential_env="AUGMENT_A2A_FROM_VOSS_TOKEN";
 const env={AUGMENT_A2A_TRIP_TOKEN:"outbound-only-secret",AUGMENT_A2A_VOSS_TOKEN:"other-outbound-secret",AUGMENT_A2A_FROM_TRIP_TOKEN:"test-trip-secret",AUGMENT_A2A_FROM_VOSS_TOKEN:"test-voss-secret"};
 const server=new A2AServer(f.roots[0],config,env);const url=await server.listen(0);const outbound:A2AConfig={...config,agent_id:"Trip",inbound_enabled:false,peers:{Augment:{...config.peers.Trip,agent_id:"Augment",url}},channels:{operations:{members:["Trip","Augment"]}}};const client=new A2AClient(f.roots[1],outbound,{...env,AUGMENT_A2A_TRIP_TOKEN:env.AUGMENT_A2A_FROM_TRIP_TOKEN});return {...f,server,client,url,env,async done(){client.close();await server.close();f.cleanup();}};}
async function rpc(url:string,token:string,method:string,params:unknown){return fetch(url+"rpc",{method:"POST",headers:{authorization:`Bearer ${token}`,"content-type":"application/json","a2a-version":"1.0"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});}
test("task listing paginates owned records and history obeys explicit bounded requests",async()=>{const f=await fixture();try{
 for(let n=0;n<3;n++)f.server.store.admitStandard("Trip",{id:`page-${n}`,text:"Fixture"});
 const first=(await(await rpc(f.url,"test-trip-secret","ListTasks",{pageSize:2,historyLength:0})).json()).result;
 assert.equal(first.tasks.length,2);assert.ok(first.nextPageToken);assert.ok(first.tasks.every((t:{history?:unknown[]})=>!t.history?.length));
 const second=(await(await rpc(f.url,"test-trip-secret","ListTasks",{pageSize:2,pageToken:first.nextPageToken})).json()).result;
 assert.equal(second.tasks.length,1);assert.equal(second.nextPageToken,"");assert.equal(new Set([...first.tasks,...second.tasks].map(t=>t.id)).size,3);
 assert.ok((await(await rpc(f.url,"test-voss-secret","ListTasks",{pageToken:first.nextPageToken})).json()).error);
 const empty=(await(await rpc(f.url,"test-trip-secret","GetTask",{id:first.tasks[0].id,historyLength:0})).json()).result;assert.ok(!empty.history?.length);
 assert.ok((await(await rpc(f.url,"test-trip-secret","ListTasks",{pageSize:10000})).json()).error);
 }finally{await f.done();}});

test("SDK server authenticates every private route, revocation and ownership",async()=>{const f=await fixture();try{
 assert.equal((await fetch(f.url+".well-known/agent-card.json")).status,200);
 for(const t of ["","wrong"])assert.equal((await rpc(f.url,t,"ListTasks",{})).status,401);
 const sent=await f.client.send("Augment",{messageId:"msg-1",text:"Harmless task."});assert.equal(sent.delivery,"received");assert.ok(sent.taskId);
 assert.equal((await f.client.get("Augment",sent.taskId!)).id,sent.taskId);
 for(const method of ["GetTask","CancelTask"]) {const response=await rpc(f.url,"test-voss-secret",method,{id:sent.taskId});assert.ok((await response.json()).error);}
 const listed=await(await rpc(f.url,"test-voss-secret","ListTasks",{})).json();assert.deepEqual(listed.result.tasks,[]);
 assert.equal((await rpc(f.url,"outbound-only-secret","ListTasks",{})).status,401);
 delete (f.env as Partial<typeof f.env>).AUGMENT_A2A_FROM_TRIP_TOKEN;assert.equal((await rpc(f.url,"test-trip-secret","GetTask",{id:sent.taskId})).status,401);
}finally{await f.done();}});

test("durable standard admission survives restart, rejects changed payload and unknown contexts",async()=>{const f=await fixture();try{
 const send={message:{messageId:"persist-1",role:"ROLE_USER",parts:[{text:"Harmless work."}]},configuration:{returnImmediately:true}};
 const first=await(await rpc(f.url,"test-trip-secret","SendMessage",send)).json();assert.ok(first.result?.task?.id,JSON.stringify(first));
 const id=first.result.task.id;await f.server.close();const config=serverConfig();config.peers.Trip.inbound_credential_env="AUGMENT_A2A_FROM_TRIP_TOKEN";config.peers.Voss.inbound_credential_env="AUGMENT_A2A_FROM_VOSS_TOKEN";const restarted=new A2AServer(f.roots[0],config,f.env);const url=await restarted.listen(0);
 try {const duplicate=await(await rpc(url,"test-trip-secret","SendMessage",send)).json();assert.equal(duplicate.result.task.id,id);
 const changed=structuredClone(send);changed.message.parts[0].text="Different effect";assert.ok((await(await rpc(url,"test-trip-secret","SendMessage",changed)).json()).error);
 const foreign={...send,message:{...send.message,messageId:"new-id",contextId:"unknown-context"}};assert.ok((await(await rpc(url,"test-trip-secret","SendMessage",foreign)).json()).error);
 }finally{await restarted.close();}
}finally{await f.done();}});

test("bounded server denies unsupported operations and oversized payloads; cancel is truthful",async()=>{const f=await fixture();try{
 const sent=await f.client.send("Augment",{messageId:"cancel-1",text:"Harmless task"});const canceled=await f.client.cancel("Augment",sent.taskId!);assert.equal(canceled.status?.state,TaskState.TASK_STATE_CANCELED);
 assert.ok((await(await rpc(f.url,"test-trip-secret","CreateTaskPushNotificationConfig",{})).json()).error);
 assert.equal((await fetch(f.url+"rpc",{method:"POST",headers:{authorization:"Bearer test-trip-secret","a2a-version":"1.0"},body:"x".repeat(140000)})).status,413);
 assert.equal((await fetch(f.url+"private")).status,401);
}finally{await f.done();}});
test("interrupted idle tasks cancel immediately without waiting for a nonexistent runner",async()=>{const f=await fixture();try{
 for(const state of ["TASK_STATE_INPUT_REQUIRED","TASK_STATE_AUTH_REQUIRED"] as const){
 const sent=await f.client.send("Augment",{messageId:state,text:"Fixture"});const task=f.server.store.claimNext()!;assert.equal(task.id,sent.taskId);f.server.store.transition(task.id,state);
 assert.equal((await f.client.cancel("Augment",task.id)).status?.state,TaskState.TASK_STATE_CANCELED);assert.equal(f.server.store.claimNext(),undefined);
 }
 }finally{await f.done();}});
