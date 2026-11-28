import { test } from "node:test";
import assert from "node:assert/strict";
import { a2aFixture } from "./a2a-fixture.ts";
import { Backchatter } from "../../mods/a2a/tools/a2a/backchatter.ts";
import { envelope } from "./a2a-fixture.ts";
import type { ChannelEvent } from "../../mods/a2a/tools/a2a/events.ts";
import { A2AServer } from "../../mods/a2a/tools/a2a/server.ts";
import { A2AClient } from "../../mods/a2a/tools/a2a/client.ts";
import type { A2AConfig } from "../../mods/a2a/tools/a2a/config.ts";
import { A2AService } from "../../mods/a2a/service.ts";
import { TaskState } from "../../mods/a2a/dependencies/a2a.ts";
import {execute} from "../../mods/a2a/tools/a2a/a2a.ts";
import {mkdirSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {stringify} from "smol-toml";
const members={operations:{members:["Augment","Trip","Voss"]}};
test("shared interrupted work continues privately without publishing private state and restarts cleanly",async()=>{
 const f=a2aFixture();let decisions=0;
 const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{Trip:{agent_id:"Trip",url:"http://127.0.0.1:9934/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_OUT",inbound_credential_env:"AUGMENT_A2A_IN",channels:["operations"]}},channels:{operations:{members:["Augment","Trip"]}}};
 const env={AUGMENT_A2A_IN:"fixture-inbound-secret",AUGMENT_A2A_OUT:"fixture-outbound-secret"};
 let service=new A2AService(f.roots[0],config,()=>({async next(){return decisions++<16?{kind:"tool",tool:"denied",arguments:{}}:{kind:"reply",message:"Completed offline fixture"};}}),env);
 const url=await service.server.listen(0);const cc:A2AConfig={...config,agent_id:"Trip",inbound_enabled:false,peers:{Augment:{...config.peers.Trip,agent_id:"Augment",url,credential_env:"AUGMENT_A2A_IN",inbound_credential_env:"AUGMENT_A2A_OUT"}}};const client=new A2AClient(f.roots[1],cc,env);
 try{const receipt=await client.send("Augment",{messageId:"interrupt-shared",text:"Fixture",channel:"operations",publicText:"@Augment Inspect fixture."});await service.step();assert.equal(service.server.store.get("Trip",receipt.taskId!).state,"TASK_STATE_INPUT_REQUIRED");
 await client.send("Augment",{messageId:"private-continue",text:"Continue fixture",taskId:receipt.taskId,contextId:receipt.contextId});await service.step();assert.equal(service.server.store.get("Trip",receipt.taskId!).state,"TASK_STATE_COMPLETED");
 const results=service.server.journal!.records().filter(e=>e.kind==="result");assert.equal(results.length,1);assert.ok(results.every(e=>!e.text.includes('completed')),'private completion must not enter the shared routing journal');
 assert.equal(service.server.store.result('Trip',receipt.taskId!),'Completed offline fixture','participant keeps private output');
 await service.close();service=new A2AService(f.roots[0],config,()=>f.provider as never,env);assert.equal(service.server.store.get("Trip",receipt.taskId!).state,"TASK_STATE_COMPLETED");
 }finally{client.close();await service.close();f.cleanup();}
});
test("service periodically retrieves origin copies without executing observed requests",async()=>{
 const f=a2aFixture();let calls=0;
 const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{Trip:{agent_id:"Trip",url:"http://127.0.0.1:9934/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_OUT",inbound_credential_env:"AUGMENT_A2A_IN",channels:["operations"]}},channels:{operations:{members:["Augment","Trip"]}}};
 const env={AUGMENT_A2A_IN:"fixture-inbound-secret",AUGMENT_A2A_OUT:"fixture-outbound-secret"};
 const origin=new A2AServer(f.roots[1],{...config,agent_id:"Trip",peers:{Augment:{...config.peers.Trip,agent_id:"Augment",credential_env:"AUGMENT_A2A_IN",inbound_credential_env:"AUGMENT_A2A_OUT"}}},env);
 const url=await origin.listen(0);const service=new A2AService(f.roots[0],{...config,peers:{Trip:{...config.peers.Trip,url}}},()=>({async next(){calls++;return {kind:"reply",message:"Never invoked"};}}),env);
 try {await service.listen(0);origin.journal!.publish({channel:"operations",recipient:"Augment",conversation:"observed",kind:"request",text:"@Augment Observe only.",responseRequired:true});
 const deadline=Date.now()+4000;while(!service.server.journal!.records().length&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
 assert.deepEqual(service.server.journal!.records(),origin.journal!.records());assert.equal(calls,0);assert.equal(service.server.store.list("Trip").length,0);
 }finally{await service.close();await origin.close();f.cleanup();}
});
test("deliberately shared request, durable receipt and real runner result stop after three records",async()=>{
 const f=a2aFixture();let calls=0;
 const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{Trip:{agent_id:"Trip",url:"http://127.0.0.1:9934/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_OUT",inbound_credential_env:"AUGMENT_A2A_IN",channels:["operations"]}},channels:{operations:{members:["Augment","Trip"]}}};
 const env={AUGMENT_A2A_IN:"fixture-inbound-secret",AUGMENT_A2A_OUT:"fixture-outbound-secret"};const service=new A2AService(f.roots[0],config,()=>({async next(){calls++;return {kind:"reply",message:"PRIVATE_RESULT_SENTINEL"};}}),env);const url=await service.server.listen(0);
 const clientConfig:A2AConfig={...config,agent_id:"Trip",inbound_enabled:false,peers:{Augment:{...config.peers.Trip,agent_id:"Augment",url,credential_env:"AUGMENT_A2A_IN",inbound_credential_env:"AUGMENT_A2A_OUT"}}};const client=new A2AClient(f.roots[1],clientConfig,env);
 try {const input={messageId:"shared-1",text:"PRIVATE_BRIEF_SENTINEL",channel:"operations",publicText:"@Augment Inspect the harmless fixture."};
 mkdirSync(join(f.roots[1],"config"));writeFileSync(join(f.roots[1],"config","a2a.toml"),stringify(clientConfig));
 const previous=process.env.AUGMENT_A2A_IN;process.env.AUGMENT_A2A_IN=env.AUGMENT_A2A_IN;
 try{const result=await execute({root:f.roots[1]} as never,{action:"send",peer:"Augment",...input});assert.equal(result.ok,true);}finally{if(previous===undefined)delete process.env.AUGMENT_A2A_IN;else process.env.AUGMENT_A2A_IN=previous;}
 const sent=await client.send("Augment",input);assert.equal(sent.delivery,"received");await service.step();assert.equal((await client.get("Augment",sent.taskId!)).status?.state,TaskState.TASK_STATE_COMPLETED);
 const copy=new Backchatter(f.roots[1],"Trip",config.channels);try{await client.syncJournal("Augment",copy);assert.equal(copy.records().length,3);assert.deepEqual(copy.records(),service.server.journal!.records());assert.doesNotMatch(JSON.stringify(copy.records()),/PRIVATE_BRIEF_SENTINEL|PRIVATE_RESULT_SENTINEL/);await client.send("Augment",input);await service.step();await client.syncJournal("Augment",copy);assert.equal(copy.records().length,3);assert.equal(calls,1);}finally{copy.close();}
 }finally{client.close();await service.close();f.cleanup();}
});
test("real authenticated origin sync fills reconnect batches without activating tasks",async()=>{
 const f=a2aFixture();const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{Trip:{agent_id:"Trip",url:"http://127.0.0.1:9934/",protocol_version:"1.0",credential_env:"AUGMENT_A2A_OUT",inbound_credential_env:"AUGMENT_A2A_IN",channels:["operations"]}},channels:{operations:{members:["Augment","Trip"]}}};
 const env={AUGMENT_A2A_IN:"fixture-inbound-secret",AUGMENT_A2A_OUT:"fixture-outbound-secret"};const server=new A2AServer(f.roots[0],config,env);const url=await server.listen(0);
 const clientConfig:A2AConfig={...config,agent_id:"Trip",inbound_enabled:false,peers:{Augment:{...config.peers.Trip,agent_id:"Augment",url,credential_env:"AUGMENT_A2A_IN"}}};
 const client=new A2AClient(f.roots[1],clientConfig,env);const copy=new Backchatter(f.roots[1],"Trip",config.channels);
 try {assert.ok(server.journal);server.journal!.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"request",text:"@Trip Inspect fixture.",responseRequired:true});
 await client.syncJournal("Augment",copy);assert.deepEqual(copy.records(),server.journal!.records());assert.equal(server.store.list("Trip").length,0);
 server.journal!.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"receipt",text:"@Trip Standing by.",responseRequired:false});
 await client.syncJournal("Augment",copy);await client.syncJournal("Augment",copy);assert.equal(copy.records().length,2);assert.equal(server.store.list("Trip").length,0);
 }finally{copy.close();client.close();await server.close();f.cleanup();}
});
test("journal retains identical origin records, reconnect gaps, duplicate and observation-only policy",()=>{
 const f=a2aFixture();let a=new Backchatter(f.roots[0],"Augment",members);const b=new Backchatter(f.roots[1],"Trip",members);
 try {const one=a.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"request",text:"@Trip Inspect fixture.",responseRequired:true});const two=a.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"result",text:"@Trip Report complete.",responseRequired:false});
 b.importOrigin("Augment",[two]);assert.deepEqual(b.gaps("Augment"),[1]);assert.equal(b.cursor("Augment"),0);
 b.importOrigin("Augment",[one,two]);assert.equal(b.cursor("Augment"),2);assert.deepEqual(b.gaps("Augment"),[]);assert.deepEqual(b.records(),a.records());
 a.close();a=new Backchatter(f.roots[0],"Augment",members);assert.equal(a.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"notice",text:"@Trip Standing by.",responseRequired:false}).origin_sequence,3);
 assert.throws(()=>b.importOrigin("Voss",[one]),/origin|sender/i);
 assert.throws(()=>b.importOrigin("Augment",[{...one,text:"@Trip Tampered."}]),/reuse|conflict/i);
 assert.throws(()=>b.importOrigin("Augment",Array(101).fill(one)),/batch/i);
 }finally {a.close();b.close();f.cleanup();}
});
test("membership, destination and nonreply kinds are enforced; private standard outbox is not a journal",()=>{
 const f=a2aFixture();const a=new Backchatter(f.roots[0],"Augment",members);
 try {assert.throws(()=>a.publish({channel:"private",recipient:"Trip",conversation:"ctx",kind:"request",text:"@Trip No.",responseRequired:true}));
 assert.throws(()=>a.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"receipt",text:"@Trip Ack.",responseRequired:true}));
 assert.throws(()=>a.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"notice",text:"@Voss Wrong.",responseRequired:false}));
 assert.throws(()=>a.importOrigin("Trip",[envelope({channel_id:"private-direct"}) as ChannelEvent]));
 assert.deepEqual(a.records(),[]);
 }finally{a.close();f.cleanup();}
});
