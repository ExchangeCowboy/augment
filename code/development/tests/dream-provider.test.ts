import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { CodexProvider } from "../../app/providers/codex.ts";
import { CodexServer } from "../../app/providers/codex-server.ts";
import { HttpProvider } from "../../app/providers/http.ts";
import { meteredProvider } from "../../app/usage.ts";
import { DREAM_SCHEMA } from "../../mods/dream/tools/dream/dream.ts";
const schema=DREAM_SCHEMA;
const harness="{{instructions}}\n{{tools}}\n{{conversation}}";

test("offline Codex transport accepts Dream task schema and raw JSON without action-string nesting",async()=>{
 const script=`const readline=require('node:readline');const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');readline.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line),p=m.params;
 if(m.method==='thread/start')send({id:m.id,result:{thread:{id:'fixture'}}});
 else if(m.method==='turn/start'){
  if(p.outputSchema.properties.kind || !p.outputSchema.properties.candidates.items.properties.sources)process.exit(9);
  send({id:m.id,result:{turn:{id:'fixture'}}});send({method:'item/completed',params:{threadId:'fixture',item:{type:'agentMessage',text:'{"candidates":[]}'}}});send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'completed'}}});
 }else send({id:m.id,result:{}});
 });`;
 const connection=new CodexServer(process.execPath,["-e",script],tmpdir(),{...process.env});
 class OfflineProvider extends CodexProvider{override async ready(){}}
 const provider=new OfflineProvider({executable:process.execPath,harness,dreamHarness:harness});provider.server=connection;
 const run={startedAt:"fixture",elapsedMs:0,failed:false,calls:[]};
 try{
  const reply=await meteredProvider(provider,run).next({mode:"dream",instructions:"Untrusted evidence only.",tools:[],history:[],responseSchema:schema,timeoutMs:2000});
  assert.deepEqual(reply,{kind:"reply",message:'{"candidates":[]}'});assert.equal(run.calls.length,1);
 }finally{await provider.close();}
});

test("offline Codex Dream timeout closes its transport rather than replaying",async()=>{
 const script=`const readline=require('node:readline');readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='thread/start')process.stdout.write(JSON.stringify({id:m.id,result:{thread:{id:'fixture'}}})+'\\n');});`;
 const connection=new CodexServer(process.execPath,["-e",script],tmpdir(),{...process.env});
 class OfflineProvider extends CodexProvider{override async ready(){}}
 const provider=new OfflineProvider({executable:process.execPath,harness,dreamHarness:harness});provider.server=connection;
 try{
  await assert.rejects(provider.next({mode:"dream",instructions:"fixture",history:[],tools:[],responseSchema:schema,timeoutMs:40}),/timed out/);assert.equal(connection.closed,true);
 }finally{await provider.close();}
});

test("HTTP Dream task timeout is per request; ordinary chat keeps the existing timeout and action protocol",async()=>{
 const original=globalThis.fetch;const requests:any[]=[];
 globalThis.fetch=async(_url,options)=>{
  const body=JSON.parse(options!.body as string);requests.push(body);
  await new Promise(resolve=>setTimeout(resolve,50));
  if(options!.signal!.aborted)throw Error("fixture timeout");
  return new Response(JSON.stringify({choices:[{finish_reason:"stop",message:{content:JSON.stringify({kind:"reply",message:"ordinary chat",tool:"",arguments:"{}"})}}]}));
 };
 const provider=new HttpProvider({type:"openai-compatible",model:"offline-fixture",base_url:"http://127.0.0.1:1/v1"},{harness,compactionHarness:harness,dreamHarness:harness});
 try{
  await assert.rejects(provider.next({mode:"dream",instructions:"fixture",history:[],tools:[],responseSchema:schema,timeoutMs:10}),/timed out/);
  assert.deepEqual(requests[0].response_format.json_schema.schema,schema);
  const action=await provider.next({instructions:"fixture",history:[],tools:[],timeoutMs:1});
  assert.deepEqual(action,{kind:"reply",message:"ordinary chat"});assert.ok(requests[1].response_format.json_schema.schema.properties.action);
 }finally{globalThis.fetch=original;}
});

test('Dream strict JSON schemas require every declared object field, with explicit empty relation arrays',()=>{
 const visit=(value:any)=>{if(!value||typeof value!=='object')return;if(value.type==='object'){assert.deepEqual([...value.required].sort(),Object.keys(value.properties).sort());assert.equal(value.additionalProperties,false);}for(const child of Object.values(value))if(Array.isArray(child))child.forEach(visit);else visit(child);};visit(schema);
});
