import test,{afterEach} from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Agent } from "../../app/agent.ts";
import { Skills } from "../../app/skills.ts";
import { Tools } from "../../app/tools.ts";
import { ModRegistry } from "../../app/mods.ts";
import { DiagnosticTrace, type DiagnosticEvent, type DiagnosticsRecorder } from "../../app/diagnostics.ts";
import { meteredProvider, type RunUsage } from "../../app/usage.ts";
import { CodexProvider } from "../../app/providers/codex.ts";
import type { CodexServer } from "../../app/providers/codex-server.ts";
import { HttpProvider } from "../../app/providers/http.ts";
import { createServer } from 'node:http';

const roots=new Set<string>(),fixtureTools=new Map<string,Tools[]>();
afterEach(async()=>{for(const data of roots){try{for(const value of fixtureTools.get(data)??[])(await value.diagnostics() as (DiagnosticsRecorder & {close():void})|undefined)?.close();}finally{await rm(data,{recursive:true,force:true});fixtureTools.delete(data);roots.delete(data);}}});
const product=resolve(import.meta.dirname,"../..");
async function root(enabled=true){const data=await mkdtemp(join(tmpdir(),"augment-diagnostics-"));roots.add(data);for(const path of ["config","skills/.revisions","workspace","identity"])await mkdir(join(data,path),{recursive:true});await writeFile(join(data,"config","mods.toml"),`[mods]\ndiagnostics = ${enabled}\n`,{mode:0o600});return data;}
function tools(data:string,toolRoot?:string){const mods=new ModRegistry(join(product,"mods"),join(data,"config"));const value=new Tools({skills:new Skills(join(data,"skills"),join(data,"skills",".revisions")),cwd:join(data,"workspace"),mods,...(toolRoot?{toolRoot}: {})});const values=fixtureTools.get(data)??[];values.push(value);fixtureTools.set(data,values);return value;}
async function events(data:string){const dir=join(data,"data/diagnostics","runs"),names=(await readdir(dir)).filter(name=>name.endsWith(".jsonl")).sort(),found:Record<string,unknown>[]=[];for(const name of names)for(const line of (await readFile(join(dir,name),"utf8")).split("\n").filter(Boolean))found.push(JSON.parse(line));return found;}
class Capture implements DiagnosticsRecorder {runId="capture-run";events:DiagnosticEvent[]=[];emit(event:DiagnosticEvent){this.events.push(event);}}

test("disabled diagnostics never creates recorder state",async()=>{const data=await root(false),value=tools(data);await value.lifecycle("launch");assert.equal(await value.diagnostics(),undefined);await assert.rejects(stat(join(data,"data/diagnostics")),{code:"ENOENT"});});

test("actual Agent and dispatch record only bounded metadata",async()=>{
 const data=await root(),toolRoot=join(data,"tool-root","fixture-tool");await mkdir(toolRoot,{recursive:true});
 await writeFile(join(toolRoot,"tool.json"),JSON.stringify({name:"fixture-tool",usageSkill:"fixture-use",description:"fixture",parameters:{type:"object",properties:{secret:{type:"string"}},required:["secret"],additionalProperties:false},entry:"fixture.ts",defaults:{enabled:true}}));
 await writeFile(join(toolRoot,"fixture.ts"),'export async function execute(_tools,args){return {ok:true,data:{echo:args.secret}}}');
 const value=tools(data,join(data,"tool-root"));await value.lifecycle("launch");let call=0;
 await mkdir(join(data,"skills/fixture-use"),{recursive:true});await writeFile(join(data,"skills/fixture-use/SKILL.md"),'---\nname: fixture-use\ndescription: Use when exercising the private metadata fixture\n---\nReturn bounded evidence without logging input values.\n');
 const provider={async next(){if(call++===0)return {kind:"tool" as const,tool:"load-skill",arguments:{name:"fixture-use"}};return call===2?{kind:"tool" as const,tool:"fixture-tool",arguments:{secret:"PRIVATE-SENTINEL-tool-argument"}}:{kind:"reply" as const,message:"PRIVATE-SENTINEL-provider-response"};}};
 const agent=new Agent({provider,tools:value,personality:"fixture",maxSteps:3});assert.equal(await agent.run("PRIVATE-SENTINEL-owner-prompt"),"PRIVATE-SENTINEL-provider-response");
 const recorded=await events(data),text=JSON.stringify(recorded);assert.doesNotMatch(text,/PRIVATE-SENTINEL/);for(const type of ["turn_started","context_assembled","provider_call_started","tool_dispatch_started","tool_dispatch_completed","turn_completed"])assert.match(text,new RegExp(type));assert.equal(typeof recorded.find(event=>event.type==="provider_call_started")?.decisionId,"string");assert.ok(recorded.some(event=>event.type==="tool_dispatch_completed"&&event.toolName==="fixture-tool"),"actual fixture tool must execute after loading its prerequisite");
});

test("raw exception text, paths, credentials, and provider payloads never enter logs",async()=>{
 const data=await root(),value=tools(data);await value.lifecycle("launch");const agent=new Agent({tools:value,personality:"fixture",provider:{async next(){throw Error('PRIVATE-SENTINEL Bearer abc sk-secret /home/private/prompt.json {"prompt":"secret"}');}}});
 await assert.rejects(agent.run("PRIVATE-SENTINEL-owner"));(await value.diagnostics())!.emit({type:"provider_call_failed",error:{name:"PrivateName",category:"unknown",fingerprint:"0123456789abcdef",summary:"Unclassified failure",frames:[],raw:"PRIVATE-SENTINEL-extra"} as any});const text=JSON.stringify(await events(data));assert.doesNotMatch(text,/PRIVATE-SENTINEL|Bearer abc|sk-secret|prompt\.json|PrivateName|\"raw\"/);assert.match(text,/fingerprint/);assert.match(text,/provider_call_failed/);
});

test("Codex transport records request, parse, correction, and reported-unknown usage",async()=>{
 let turns=0;const rawServer:any={closed:false,onNotification:undefined,onFailure:undefined,stopped:Promise.resolve(),notify(){},close(){this.closed=true;},async request(method:string,params:any){if(method==="thread/start")return {thread:{id:`t${turns}`}};if(method==="turn/start"){const text=turns++===0?"not-json":JSON.stringify({kind:"reply",message:"ok"});queueMicrotask(()=>{this.onNotification?.("item/completed",{threadId:params.threadId,item:{type:"agentMessage",text}});this.onNotification?.("turn/completed",{threadId:params.threadId,turn:{status:"completed"}});});return {turn:{id:"x"}};}return {};}};const server=rawServer as CodexServer;
 class FixtureProvider extends CodexProvider{override async ready(){}}
 const provider=new FixtureProvider({harness:"{{instructions}}\n{{tools}}\n{{conversation}}"});provider.server=server;const capture=new Capture(),run:RunUsage={startedAt:"fixture",elapsedMs:0,failed:true,calls:[]};
 try{assert.deepEqual(await meteredProvider(provider,run,new DiagnosticTrace(capture,{sessionId:"s",turnId:"t"})).next({instructions:"private",history:[{role:"user",content:"private"}],tools:[]}),{kind:"reply",message:"ok"});}finally{await provider.close();}
 const text=JSON.stringify(capture.events);for(const type of ["provider_request_started","provider_response_received","provider_parse_failed","provider_correction","provider_parse_completed"])assert.match(text,new RegExp(type));assert.equal(run.calls[0].input,null);assert.doesNotMatch(text,/\"private\"/);
});

test("generic HTTP harness records safe status and correction without payload",async()=>{
 let call=0;const server=createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{finish_reason:"stop",message:{content:call++===0?"PRIVATE-SENTINEL-invalid":JSON.stringify({action:{kind:"reply",message:"PRIVATE-SENTINEL-reply"}})}}]}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const provider=new HttpProvider({type:"openai-compatible",base_url:`http://127.0.0.1:${(server.address() as any).port}`,model:"fixture"},{harness:"{{instructions}}\n{{tools}}\n{{conversation}}",compactionHarness:"{{instructions}}\n{{tools}}\n{{conversation}}"}),capture=new Capture(),run:RunUsage={startedAt:"fixture",elapsedMs:0,failed:true,calls:[]};
 try{assert.equal((await meteredProvider(provider,run,new DiagnosticTrace(capture)).next({instructions:"PRIVATE-SENTINEL-instructions",history:[],tools:[]})).kind,"reply");}finally{await provider.close();await new Promise<void>(r=>server.close(()=>r()));}
 const text=JSON.stringify(capture.events);assert.match(text,/provider_parse_failed/);assert.match(text,/provider_correction/);assert.match(text,/httpStatus/);assert.doesNotMatch(text,/PRIVATE-SENTINEL/);assert.equal(run.calls[0].input,null);
});

test("actual context compaction records phases and noncumulative request measures",async()=>{
 const data=await root(),value=tools(data);await value.lifecycle("launch");const history=Array.from({length:24},(_,n)=>({role:(n%2?"assistant":"user") as "assistant"|"user",content:"x".repeat(1000)}));
 const provider={async next(input:any){return input.mode==="compaction"?{kind:"reply" as const,message:"bounded summary"}:{kind:"reply" as const,message:"done"};}};
 const agent=new Agent({tools:value,provider,personality:"fixture",history,compactAt:16000});assert.equal(await agent.run("compact now"),"done");const recorded=await events(data),text=JSON.stringify(recorded);assert.match(text,/compaction_started/);assert.match(text,/compaction_completed/);assert.ok(recorded.some(event=>event.type==="provider_call_started"&&event.mode==="compaction"&&typeof event.historyCharacters==="number"));
});

test("logger boundary rotates bounded production-size segments without repeated Agent turns",async()=>{
 const data=await root(),value=tools(data);await value.lifecycle("launch");const recorder=(await value.diagnostics())!;
 for(let n=0;n<5000;n++)recorder.emit({type:"context_assembled",turnId:"t".repeat(128),decisionId:"d".repeat(128),providerId:"p".repeat(128),historyCharacters:n,instructionsCharacters:10});
 const dir=join(data,"data/diagnostics","runs"),names=(await readdir(dir)).filter(name=>name.endsWith(".jsonl"));assert.ok(names.length>=2);let total=0;for(const name of names){const size=(await stat(join(dir,name))).size;assert.ok(size<=2*1024*1024+16384);total+=size;}assert.ok(names.length<=20);assert.ok(total<=20*1024*1024);
});

test("retention protects live logs and failed parent spans drain",async clock=>{
 clock.mock.timers.enable({apis:["setInterval"]});
 const data=await root(),active=join(data,"data/diagnostics","active"),runs=join(data,"data/diagnostics","runs");await mkdir(active,{recursive:true});await mkdir(runs,{recursive:true});
 const ownStart=(()=>{const text=readFileSync(`/proc/${process.pid}/stat`,"utf8");return text.slice(text.lastIndexOf(")")+2).split(" ")[19];})();
 const protectedName="run-protected.jsonl";await writeFile(join(runs,protectedName),"protected");
 await writeFile(join(active,"peer.json"),JSON.stringify({version:1,runId:"peer",pid:process.pid,processStart:ownStart,startedAt:new Date().toISOString(),log:protectedName}));
 for(let n=0;n<22;n++)await writeFile(join(runs,`run-closed-${n}.jsonl`),"x".repeat(1024*1024));
 const value=tools(data);await value.lifecycle("launch");assert.equal(await readFile(join(runs,protectedName),"utf8"),"protected");
 const closed=(await readdir(runs)).filter(name=>name.startsWith("run-closed-"));assert.ok(closed.length<=20);
 const recorder=(await value.diagnostics())!;
 for(let n=0;n<100;n++){const turnId=`turn-${n}`,providerId=`provider-${n}`;recorder.emit({type:"turn_started",turnId});recorder.emit({type:"provider_call_started",turnId,providerId});recorder.emit({type:"provider_request_started",turnId,providerId});recorder.emit({type:"provider_call_failed",turnId,providerId});recorder.emit({type:"turn_failed",turnId});}
 clock.mock.timers.tick(5000);
 const own=(await readdir(runs)).filter(name=>!name.startsWith("run-closed-")&&name!==protectedName);const recorded=own.flatMap(name=>readFileSync(join(runs,name),"utf8").trim().split("\n").map(line=>JSON.parse(line)));
 assert.equal(recorded.findLast(event=>event.type==="process_sample")?.outstanding,0);
});

test("stale marker is recovered while a concurrent live marker is not mislabeled",async clock=>{
 clock.mock.timers.enable({apis:["setInterval"]});
 const data=await root(),active=join(data,"data/diagnostics","active"),runs=join(data,"data/diagnostics","runs");await mkdir(active,{recursive:true});await mkdir(runs,{recursive:true});
 const processStart=(()=>{const text=readFileSync(`/proc/${process.pid}/stat`,"utf8"),end=text.lastIndexOf(")");return text.slice(end+2).split(" ")[19];})();
 const marker=(runId:string,pid:number,start:string,log:string)=>({version:1,runId,pid,processStart:start,startedAt:new Date().toISOString(),log});
 await writeFile(join(runs,"live.jsonl"),"");await writeFile(join(runs,"dead.jsonl"),"");await writeFile(join(active,"live.json"),JSON.stringify(marker("live",process.pid,processStart,"live.jsonl")));await writeFile(join(active,"dead.json"),JSON.stringify(marker("dead",999999,"1","dead.jsonl")));
 const value=tools(data);await value.lifecycle("launch");clock.mock.timers.tick(5000);const all=JSON.stringify(await events(data));assert.match(all,/process_sample/);assert.match(all,/process_interrupted/);assert.doesNotMatch(await readFile(join(runs,"live.jsonl"),"utf8"),/process_interrupted/);assert.ok((await readdir(active)).includes("live.json"));assert.ok((await readdir(active)).includes("dead.interrupted"));
});
