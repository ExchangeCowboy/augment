import {modDataDirectory} from "../../app/mod-data.ts";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
const {parse}=createRequire(new URL("../../app/package.json",import.meta.url))("smol-toml") as typeof import("smol-toml");

type Event=Record<string,unknown>;
const directory=(data:string)=>modDataDirectory(data,"diagnostics","diagnostics");
function logs(data:string):string[]{const root=join(directory(data),"runs");if(!existsSync(root))return [];return readdirSync(root).filter(name=>name.endsWith(".jsonl")).sort((a,b)=>statSync(join(root,a)).mtimeMs-statSync(join(root,b)).mtimeMs);}
function readEvents(path:string,limit=5000):Event[]{const bytes=readFileSync(path,"utf8");const lines=bytes.split("\n").filter(Boolean).slice(-limit),events:Event[]=[];for(const line of lines)try{const value=JSON.parse(line);if(value&&typeof value==="object"&&!Array.isArray(value))events.push(value);}catch{}return events;}
function enabled(data:string):boolean {try{const value=parse(readFileSync(join(data,"config","mods.toml"),"utf8")) as {mods?:Record<string,unknown>};return value.mods?.diagnostics===true;}catch{return false;}}
function active(data:string):{live:number;interrupted:number}{const root=join(directory(data),"active");if(!existsSync(root))return {live:0,interrupted:0};const names=readdirSync(root);return {live:names.filter(name=>name.endsWith(".json")).length,interrupted:names.filter(name=>name.endsWith(".interrupted")).length};}
function latest(data:string,preferFailure=false):{path:string;events:Event[]}|undefined {
 const names=logs(data);if(!names.length)return;
 const segments=names.map(name=>({name,events:readEvents(join(directory(data),"runs",name))}));
 const failed=preferFailure?segments.findLast(segment=>segment.events.some(event=>String(event.type).endsWith("_failed")||event.type==="process_interrupted")):undefined;
 const name=(failed??segments.at(-1)!).name;
 const run=/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.\d{3,}\.jsonl$/.exec(name)?.[1];
 const selected=segments.filter(segment=>run?segment.name.includes(run):segment.name===name).sort((a,b)=>a.name.localeCompare(b.name));
 return {path:join(directory(data),"runs",name),events:selected.flatMap(segment=>segment.events)};
}
function value(event:Event|undefined,key:string,fallback="unknown"):string{return event?.[key]===undefined?fallback:String(event[key]);}
function currentWork(events:Event[]):string {
 const outstanding=new Map<string,Event>();
 for(const event of events){
  const type=String(event.type),id=String(event.toolId??event.providerId??event.decisionId??event.turnId??"");
  if(type==="process_started")continue;
  if(type.endsWith("_started"))outstanding.set(`${type.slice(0,-8)}:${id}`,event);
  else if(type.endsWith("_completed")||type.endsWith("_failed")||type==="provider_response_received"){
   const base=type==="provider_response_received"?"provider_request":type.replace(/_(?:completed|failed)$/,"");outstanding.delete(`${base}:${id}`);
   for(const [key,span] of outstanding)if((base==="turn"&&event.turnId&&span.turnId===event.turnId)||(base==="provider_call"&&event.providerId&&span.providerId===event.providerId))outstanding.delete(key);
  }
 }
 return String([...outstanding.values()].at(-1)?.type??"idle");
}

export function diagnosticsCommand(data:string,args:string[]):void {
 const command=args[0]??"status";if(args.length>1||!["status","report","recent"].includes(command))throw Error("Usage: augment diagnostics [status | report | recent]");
 const root=directory(data),state=active(data),files=logs(data);
 if(command==="status"){
  console.log(`Diagnostics mod setting: ${enabled(data)?"enabled (takes effect after restart)":"off"}\nActive process markers: ${state.live}\nRecovered interrupted runs: ${state.interrupted}\nLog segments: ${files.length}\nLogs: ${root}`);return;
 }
 const last=latest(data,command==="report");if(!last){console.log(`No diagnostics logs. Logs: ${root}`);return;}
 if(command==="recent"){
  for(const event of last.events.slice(-50))console.log(JSON.stringify(event));console.log(`Log: ${last.path}`);return;
 }
 const events=last.events,started=events.find(event=>event.type==="process_started"),ended=events.findLast(event=>event.type==="process_completed"||event.type==="process_interrupted");
 const failure=events.findLast(event=>String(event.type).endsWith("_failed")||event.type==="process_interrupted");
 const sample=events.findLast(event=>event.type==="process_sample"),lastComplete=events.findLast(event=>event.type!=="process_completed"&&String(event.type).endsWith("_completed"));
 const turns=events.filter(event=>event.type==="turn_started").length,providers=events.filter(event=>event.type==="provider_call_started").length,tools=events.filter(event=>event.type==="tool_dispatch_started").length;
 console.log([
  `Diagnostics failure report (most recent retained failure, otherwise latest run)`, `Run: ${value(started,"runId",value(events[0],"runId"))}`, `Started: ${value(started,"at")}`,
  `Process state: ${ended?value(ended,"status",String(ended.type)):"active or ended without a completion marker"}`,
  `Last complete step: ${value(lastComplete,"type",value(sample,"lastCompleteStep","none"))}`, `Current step: ${currentWork(events)}`,
  `Observed retained work: ${turns} turns, ${providers} provider calls, ${tools} tool dispatches`,
  `Latest sample: RSS ${value(sample,"rssBytes")}, heap ${value(sample,"heapUsedBytes")}, event-loop p99 ${value(sample,"eventLoopP99Ms")} ms, outstanding ${value(sample,"outstanding")}`,
  failure?`Latest failure: ${value(failure,"type")} / ${value(failure.error as Event,"category")} / fingerprint ${value(failure.error as Event,"fingerprint")}`:"Latest failure: none recorded",
  `Log SHA256: ${createHash("sha256").update(readFileSync(last.path)).digest("hex")}`,`Log: ${last.path}`,
 ].join("\n"));
}
