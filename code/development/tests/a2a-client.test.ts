import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { A2AClient } from "../../mods/a2a/tools/a2a/client.ts";
import { parseA2AConfig } from "../../mods/a2a/tools/a2a/config.ts";
import { execute } from "../../mods/a2a/tools/a2a/a2a.ts";

const configText = `enabled = true
inbound_enabled = false
backchatter_enabled = true
agent_id = "Augment"
bind_host = "127.0.0.1"
bind_port = 9935
incoming_policy = "queue_while_interactive"
max_workers = 1
[peers.Trip]
agent_id = "Trip"
url = "http://127.0.0.1:9934/"
protocol_version = "1.0"
credential_env = "AUGMENT_A2A_TRIP_TOKEN"
channels = ["operations"]
[channels.operations]
members = ["Augment", "Trip"]
`;
test("A2A configuration rejects trust escalation and malformed membership", () => {
  assert.equal(parseA2AConfig(configText).peers.Trip.agent_id, "Trip");
  for (const text of [configText.replace('agent_id = "Trip"','agent_id = "Voss"'), configText.replace('127.0.0.1:9934','192.168.100.34:9934'),configText.replace('credential_env =','token ='),configText.replace('["Augment", "Trip"]','["Augment", "Trip", "Trip"]'),configText.replace('protocol_version = "1.0"','protocol_version = "0.3"'),configText.replace('max_workers = 1','max_workers = 2')]) assert.throws(()=>parseA2AConfig(text));
});
test("A2A dispatcher rejects arbitrary actions and hides credential references",async()=>{
 const {mkdirSync,writeFileSync}=await import("node:fs");
 const root=mkdtempSync(join(tmpdir(),"augment-a2a-dispatch-"));
 try{
  mkdirSync(join(root,"config"));writeFileSync(join(root,"config","a2a.toml"),configText);
  const tools={root} as Parameters<typeof execute>[0];
  const peers=await execute(tools,{action:"peers"});assert.equal(peers.ok,true);
  assert.doesNotMatch(JSON.stringify(peers),/credential_env|AUGMENT_A2A_TRIP_TOKEN/);
  await assert.rejects(execute(tools,{action:"send",peer:"Trip",messageId:"msg",text:"Fixture",url:"https://evil.example"}));
  await assert.rejects(execute(tools,{action:"arbitrary-command"}));
 }finally{rmSync(root,{recursive:true,force:true});}
});
async function fixture() {
  const root=mkdtempSync(join(tmpdir(),"augment-outbound-")); let calls=0, posts=0, redirect=false, external=false, oversized=false, drop=false, unsafeArtifact=false;
  let extensions:{uri:string;required:boolean}[]=[];let extensionHeader:string|undefined;
  const server=createServer(async(req,res)=>{
    calls++;
    if(redirect){res.writeHead(302,{location:"http://127.0.0.1:1/stolen"});res.end();return;}
    if(oversized){res.end("x".repeat(1100000));return;}
    const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
    if(req.method==="GET") {res.setHeader("content-type","application/json");res.end(JSON.stringify({name:"Trip",description:"Offline protocol fixture",version:"test",supportedInterfaces:[{url:external?"http://127.0.0.1:1/rpc":base+"/rpc",protocolBinding:"JSONRPC",protocolVersion:"1.0"}],capabilities:{streaming:false,extensions},defaultInputModes:["text/plain"],defaultOutputModes:["text/plain"],skills:[]}));return;}
    extensionHeader=req.headers["a2a-extensions"] as string|undefined;
    assert.equal(req.headers.authorization,"Bearer fixture-token"); posts++;
    let body="";for await(const chunk of req)body+=chunk;
    const rpc=JSON.parse(body);
    if(rpc.method==="SendMessage") {
      assert.equal(rpc.params.message.parts[0].text,rpc.params.message.messageId==="message-lost"?"Harmless action.":"Inspect harmless fixture.");
      assert.equal(rpc.params.configuration.returnImmediately,true);
    }
    if(drop){req.socket.destroy();return;}
    const task={id:"task-1",contextId:"context-1",status:{state:"TASK_STATE_SUBMITTED"},artifacts:unsafeArtifact?[{artifactId:"unsafe",parts:[{url:"file:///private/secret"}]}]:[],history:[]};
    res.setHeader("content-type","application/json");res.end(JSON.stringify({jsonrpc:"2.0",id:rpc.id,result:rpc.method==="SendMessage"?{task}:task}));
  });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  const config=parseA2AConfig(configText.replace('127.0.0.1:9934',`127.0.0.1:${(server.address() as {port:number}).port}`));
  const client=new A2AClient(root,config,{AUGMENT_A2A_TRIP_TOKEN:"fixture-token"},500);
  return {root,config,client,counts:()=>({calls,posts}),extensions:(value:typeof extensions)=>{extensions=value;},extensionHeader:()=>extensionHeader,flags:(v:{redirect?:boolean;external?:boolean;oversized?:boolean;drop?:boolean;unsafeArtifact?:boolean})=>{redirect=v.redirect??false;external=v.external??false;oversized=v.oversized??false;drop=v.drop??false;unsafeArtifact=v.unsafeArtifact??false;},async cleanup(){client.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));rmSync(root,{recursive:true,force:true});}};
}
test("peer-required unsupported extensions reject before any task POST",async()=>{
 const f=await fixture();try{
  f.extensions([{uri:"urn:review:unsupported-required",required:true}]);
  await assert.rejects(f.client.send("Trip",{messageId:"required-unknown",text:"Inspect harmless fixture."}),/extension/i);
  assert.equal(f.counts().posts,0);
 }finally{await f.cleanup();}
});
test("supported required Backchatter is explicitly negotiated, not inferred from advertisement",async()=>{
 const f=await fixture();try{
  const uri="urn:augment:backchatter:v1";f.extensions([{uri,required:true}]);
  await assert.rejects(f.client.send("Trip",{messageId:"private-required",text:"Inspect harmless fixture."}),/extension/i);
  assert.equal(f.counts().posts,0);
  const result=await f.client.send("Trip",{messageId:"shared-required",text:"Inspect harmless fixture.",channel:"operations",publicText:"@Trip Inspect fixture."});
  assert.equal(result.delivery,"received");assert.equal(f.extensionHeader(),uri);assert.equal(f.counts().posts,1);
 }finally{await f.cleanup();}
});
test("outbound SDK receives immediate receipt, persists ownership, gets artifacts and requests cancellation",async()=>{
 const f=await fixture();try{
  const receipt=await f.client.send("Trip",{messageId:"message-1",text:"Inspect harmless fixture."});
  assert.equal(receipt.delivery,"received");assert.equal(receipt.taskId,"task-1");
  assert.equal((await f.client.get("Trip","task-1")).id,"task-1");
  assert.equal((await f.client.cancel("Trip","task-1")).status?.state,1);
  await assert.rejects(f.client.get("Unknown","task-1"));
  await assert.rejects(f.client.send("Trip",{messageId:"message-2",text:"Continue.",contextId:"foreign-context"}));
  const before=f.counts().posts;
  assert.equal((await f.client.send("Trip",{messageId:"message-1",text:"Inspect harmless fixture."})).taskId,"task-1");assert.equal(f.counts().posts,before);
  await assert.rejects(f.client.send("Trip",{messageId:"message-1",text:"Changed side effect."}));
 }finally{await f.cleanup();}
});
test("lost reply stays uncertain across restart and cannot silently replay",async()=>{
 const f=await fixture();try{
  f.flags({drop:true});const receipt=await f.client.send("Trip",{messageId:"message-lost",text:"Harmless action."});
  assert.equal(receipt.delivery,"outcome_unknown");assert.equal(f.counts().posts,1);
  const second=new A2AClient(f.root,f.config,{AUGMENT_A2A_TRIP_TOKEN:"fixture-token"},500);
  try{assert.equal((await second.send("Trip",{messageId:"message-lost",text:"Harmless action."})).delivery,"outcome_unknown");assert.equal(f.counts().posts,1);}finally{second.close();}
 }finally{await f.cleanup();}
});
test("discovery refuses redirects, endpoint changes, oversized bodies and unsupported extensions without credential leakage",async()=>{
 const f=await fixture();try{
  f.flags({redirect:true});await assert.rejects(f.client.discover("Trip"));
  f.flags({external:true});await assert.rejects(f.client.discover("Trip"));
  f.flags({oversized:true});await assert.rejects(f.client.discover("Trip"));
  f.flags({});await assert.rejects(f.client.send("Trip",{messageId:"extension-1",text:"Fixture.",requiredExtension:"urn:augment:backchatter:v1"}));
  assert.equal(f.counts().posts,0);
  await assert.rejects(f.client.get("Trip","unknown-task"));
 }finally{await f.cleanup();}
});
test("peer artifact references cannot import local files or trigger ambient credential fetches",async()=>{
 const f=await fixture();try{
  await f.client.send("Trip",{messageId:"message-1",text:"Inspect harmless fixture."});
  f.flags({unsafeArtifact:true});
  await assert.rejects(f.client.get("Trip","task-1"),/artifact/i);
 }finally{await f.cleanup();}
});
test("concurrent duplicate sends return stable delivery without a second POST",async()=>{
 const f=await fixture();try{
  const results=await Promise.all([1,2].map(()=>f.client.send("Trip",{messageId:"message-1",text:"Inspect harmless fixture."})));
  assert.equal(f.counts().posts,1);
  assert.ok(results.every(r=>r.messageId==="message-1"));
 }finally{await f.cleanup();}
});
test("outbound database cannot be reopened as a different local principal",async()=>{
 const f=await fixture();try{
  assert.throws(()=>new A2AClient(f.root,parseA2AConfig(configText.replaceAll('"Augment"','"Another"')),{}),/identity/i);
 }finally{await f.cleanup();}
});
