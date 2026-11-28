import { test } from "node:test";
import assert from "node:assert/strict";
import { a2aFixture } from "./a2a-fixture.ts";
import { A2AService } from "../../mods/a2a/service.ts";
import { SessionGate } from "../../app/a2a-session-gate.ts";
import type { A2AConfig } from "../../mods/a2a/tools/a2a/config.ts";
const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:false,agent_id:"Augment",bind_host:"127.0.0.1",bind_port:9935,incoming_policy:"queue_while_interactive",max_workers:1,peers:{},channels:{}};
test("single service queues behind foreground and serializes task-only providers",async()=>{
 const f=a2aFixture();let calls=0,active=0,max=0;let resolve:undefined|(()=>void);
 const gate=new SessionGate(f.roots[0]);const owner=gate.enterOwner();
 const service=new A2AService(f.roots[0],config,()=>({async next(){calls++;active++;max=Math.max(max,active);await new Promise<void>(r=>{resolve=r;});active--;return {kind:"reply",message:"Offline fixture result"};}}));
 try {const store=service.server.store;const one=store.admitStandard("Trip",{id:"one",text:"One fixture"});store.admitStandard("Trip",{id:"two",text:"Two fixture"});
 await service.step();assert.equal(calls,0);gate.leaveOwner(owner);
 const pending=service.step();await new Promise(r=>setImmediate(r));assert.equal(calls,1);await service.step();assert.equal(calls,1);
 assert.throws(()=>new A2AService(f.roots[0],config,()=>f.provider as never),/already|locked/i);
 resolve!();await pending;assert.equal(store.get("Trip",one.id).state,"TASK_STATE_COMPLETED");assert.equal(store.result("Trip",one.id),"Offline fixture result");
 const next=service.step();await new Promise(r=>setImmediate(r));resolve!();await next;assert.equal(calls,2);assert.equal(max,1);
 }finally {await service.close();gate.close();f.cleanup();}
});
test("startup marks prior in-flight uncertain and will not replay it",async()=>{
 const f=a2aFixture();let calls=0;const factory=()=>({async next(){calls++;return {kind:"reply" as const,message:"No replay"};}});
 const first=new A2AService(f.roots[0],config,factory);const task=first.server.store.admitStandard("Trip",{id:"uncertain",text:"Fixture"});first.server.store.claimNext();await first.close();
 const second=new A2AService(f.roots[0],config,factory);
 try {await second.step();assert.equal(calls,0);assert.equal(second.server.store.get("Trip",task.id).reconciliation,"uncertain");}
 finally{await second.close();f.cleanup();}
});
