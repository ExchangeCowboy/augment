import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { a2aFixture } from "./a2a-fixture.ts";
import { SessionGate, ServiceLock } from "../../app/a2a-session-gate.ts";
import { runPeerTask } from "../../mods/a2a/tools/a2a/runner.ts";
import type { Provider, ProviderInput, Action } from "../../app/types.ts";

test("owner sessions queue inbound work and abandoned owners do not expire", () => {
 const f=a2aFixture(); const owner=new SessionGate(f.roots[0]), worker=new SessionGate(f.roots[0]);
 try {
  const lease=owner.enterOwner(); assert.equal(worker.claimWorker(),false);
  owner.close(); const reopened=new SessionGate(f.roots[0]);
  try { assert.equal(reopened.claimWorker(),false); reopened.leaveOwner(lease); assert.equal(worker.claimWorker(),true);
   assert.throws(()=>reopened.enterOwner(),/inbound/i); assert.equal(reopened.claimWorker(),false);
   worker.releaseWorker(); const second=reopened.enterOwner(); reopened.leaveOwner(second);
  } finally { reopened.close(); }
 } finally { worker.close(); f.cleanup(); }
});

test("service lock rejects a second writer and becomes available after close", () => {
 const f=a2aFixture(); const first=new ServiceLock(f.roots[0]);
 try { assert.throws(()=>new ServiceLock(f.roots[0]),/already|locked/i); first.close(); const next=new ServiceLock(f.roots[0]); next.close(); }
 finally { first.close(); f.cleanup(); }
});

test("peer execution receives only task input and restricted task-owned file tools", async () => {
 const f=a2aFixture(); const root=f.roots[0];mkdirSync(join(root,"identity"));writeFileSync(join(root,"identity","user.md"),"PRIVATE_OWNER_SENTINEL");
 const seen:ProviderInput[]=[];mkdirSync(join(root,"config"),{recursive:true});writeFileSync(join(root,"config/mods.toml"),'[mods]\nload-skill=true\na2a=true\n'); const actions:Action[]=[
  {kind:"tool",tool:"load-skill",arguments:{name:"a2a-task-use"}},
  {kind:"tool",tool:"run-command",arguments:{command:"cat ../../identity/user.md"}},
  {kind:"tool",tool:"task_read",arguments:{name:"../../identity/user.md"}},
  {kind:"tool",tool:"task_write",arguments:{name:"result.txt",text:"safe result"}},
  {kind:"tool",tool:"task_read",arguments:{name:"result.txt"}},
  {kind:"reply",message:"Done."}];
 let closed=0;const p:Provider={async next(input){seen.push(structuredClone(input));return actions.shift()!;},async close(){closed++;}};
 try { const result=await runPeerTask(root,"task-1","Harmless supplied task",()=>p,()=>false);
  assert.equal(result.state,"TASK_STATE_COMPLETED"); assert.equal(closed,1);
  assert.equal(readFileSync(join(root,"workspace","a2a","task-1","result.txt"),"utf8"),"safe result");
  assert.ok(seen.every(i=>!JSON.stringify(i).includes("PRIVATE_OWNER_SENTINEL")));
  assert.deepEqual(seen[0].tools.map(t=>t.name),["task_read","task_write","load-skill"]);
  assert.match(seen[2].history.at(-1)!.content,/denied/i);assert.match(seen[3].history.at(-1)!.content,/denied/i);
  assert.equal(readFileSync(join(root,"identity","user.md"),"utf8"),"PRIVATE_OWNER_SENTINEL");
 } finally { f.cleanup(); }
});

test("peer file tools deny symlinks and replacement writes; cancellation stops before action", async () => {
 const f=a2aFixture();const r=f.roots[0]; let calls=0;
 try {
  mkdirSync(join(r,"workspace","a2a","task-2"),{recursive:true});writeFileSync(join(r,"private.txt"),"SECRET");
  symlinkSync(join(r,"private.txt"),join(r,"workspace","a2a","task-2","link"));
  mkdirSync(join(r,"config"),{recursive:true});writeFileSync(join(r,"config/mods.toml"),'[mods]\nload-skill=true\na2a=true\n');
  const actions:Action[]=[{kind:"tool",tool:"load-skill",arguments:{name:"a2a-task-use"}},{kind:"tool",tool:"task_read",arguments:{name:"link"}},{kind:"tool",tool:"task_write",arguments:{name:"link",text:"bad"}},{kind:"reply",message:"Stopped."}];
  const seen:ProviderInput[]=[];await runPeerTask(r,"task-2","Read link",()=>({async next(i){seen.push(structuredClone(i));return actions.shift()!;}}),()=>false);
  assert.match(seen[2].history.at(-1)!.content,/denied/i);assert.match(seen[3].history.at(-1)!.content,/denied/i);
  assert.equal(readFileSync(join(r,"private.txt"),"utf8"),"SECRET");
  const result=await runPeerTask(r,"task-3","Canceled",()=>({async next(){calls++;return {kind:"reply",message:"No"};}}),()=>true);
  assert.equal(result.state,"TASK_STATE_CANCELED");assert.equal(calls,0);
 } finally { f.cleanup(); }
});
