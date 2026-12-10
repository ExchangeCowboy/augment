import {modDataDirectory} from "../../app/mod-data.ts";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { Tools } from "../../app/tools.ts";
import type { DiagnosticEvent, DiagnosticsRecorder, SafeDiagnosticError } from "../../app/diagnostics.ts";

const SEGMENT_BYTES=2*1024*1024,TOTAL_BYTES=20*1024*1024,MAX_FILES=20,SAMPLE_MS=5000;
const identifiers=new Set(["runId","sessionId","turnId","decisionId","providerId","toolId"]);
const fields=new Set([
 "type",...identifiers,"operation","mode","status","phase","reason","providerKind","actionKind","toolName","frontend",
 "runtimeRevision","activeTurns","mainSettingsChanged","toolSettingsChanged","modChoicesChanged","invalidSavedSettings",
 "durationMs","decision","attempt","httpStatus","instructionsCharacters","historyEntries","historyCharacters","toolCount","pinnedEntries","contextCharacters",
 "baseInstructionsCharacters","conversationCharacters","promptCharacters","responseCharacters","requestBytes","responseBytes","argumentKeyCount","replyCharacters",
 "inputTokens","cachedInputTokens","outputTokens","beforeCharacters","afterCharacters","complete","ok","error",
]);
const safeText=/^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$/;
const stringValues:Record<string,Set<string>>={
 type:new Set(["turn_started","turn_completed","turn_failed","decision_started","decision_completed","decision_failed","context_assembled","compaction_started","compaction_retrying","compaction_completed","provider_call_started","provider_call_completed","provider_call_failed","provider_ready_started","provider_ready_completed","provider_ready_failed","provider_attempt_started","provider_attempt_completed","provider_attempt_failed","provider_correction","provider_request_started","provider_response_received","provider_parse_completed","provider_parse_failed","tool_dispatch_started","tool_dispatch_completed","tool_dispatch_failed","memory_write_started","memory_write_completed","memory_write_failed","frontend_delivery","runtime_state"]),
 operation:new Set(["conversation"]),mode:new Set(["decision","compaction","memory","dream","skill-review"]),status:new Set(["completed","failed","interrupted","process_exit","ready","pending","reloading"]),phase:new Set(["started","retrying","completed"]),reason:new Set(["validation","invalid_action","startup","observe","apply"]),providerKind:new Set(["codex","http","demo","fixture"]),actionKind:new Set(["reply","tool"]),frontend:new Set(["terminal","webui","avatar"]),
};
const errorSummaries:Record<string,string>={rate_limit:"Service rate limit",timeout:"Operation timed out",authentication:"Authentication or authorization failure",connection:"Connection or child process failure",invalid_response:"Invalid or unreadable provider response",context_limit:"Context or size limit failure",tool:"Tool dispatch failure",persistence:"Persistence failure",access:"Access denied",filesystem:"Filesystem failure",unknown:"Unclassified failure"};
type Marker={version:1;runId:string;pid:number;processStart:string;startedAt:string;log:string};

function processStart(pid=process.pid):string {
 try {const text=readFileSync(`/proc/${pid}/stat`,"utf8"),end=text.lastIndexOf(")");return text.slice(end+2).split(" ")[19]??"unknown";} catch {return "unknown";}
}
function live(marker:Marker):boolean {
 try {process.kill(marker.pid,0);} catch(error){return (error as NodeJS.ErrnoException).code==="EPERM";}
 const start=processStart(marker.pid);return marker.processStart==="unknown"||start==="unknown"||start===marker.processStart;
}
function privateDirectory(path:string):void {mkdirSync(path,{recursive:true,mode:0o700});const info=lstatSync(path);if(!info.isDirectory()||info.isSymbolicLink()||(process.getuid&&info.uid!==process.getuid()))throw Error("Unsafe diagnostics directory.");chmodSync(path,0o700);}
function safeError(value:unknown):value is SafeDiagnosticError {
 if(!value||typeof value!=="object"||Array.isArray(value))return false;const e=value as Record<string,unknown>;
 return typeof e.name==="string"&&safeText.test(e.name)&&typeof e.category==="string"&&errorSummaries[e.category]!==undefined&&e.summary===errorSummaries[e.category]&&typeof e.fingerprint==="string"&&/^[0-9a-f]{16}$/.test(e.fingerprint)&&Array.isArray(e.frames)&&e.frames.length<=6&&e.frames.every(frame=>typeof frame==="string"&&/^[a-zA-Z0-9_.-]+:\d+:\d+$/.test(frame));
}

class Recorder implements DiagnosticsRecorder {
 readonly runId=randomUUID();readonly root:string;readonly directory:string;readonly active:string;
 private marker:Marker;private fd=-1;private segment=0;private bytes=0;private sequence=0;private pendingSync=0;private closed=false;
 private timer:NodeJS.Timeout;private histogram=monitorEventLoopDelay({resolution:20});private outstanding=new Map<string,{type:string;turnId:unknown;providerId:unknown}>();private lastCompleteStep="process_started";private currentStep="idle";
 private onExit=()=>this.close("process_exit");
 constructor(tools:Tools){
  this.root=tools.root;this.directory=modDataDirectory(this.root,"diagnostics","diagnostics");privateDirectory(this.directory);privateDirectory(join(this.directory,"runs"));privateDirectory(join(this.directory,"active"));
  this.recover();const startedAt=new Date().toISOString();const log=this.logName(startedAt,0);this.active=join(this.directory,"active",`${this.runId}.json`);
  this.marker={version:1,runId:this.runId,pid:process.pid,processStart:processStart(),startedAt,log};
  writeFileSync(this.active,JSON.stringify(this.marker),{flag:"wx",mode:0o600});this.open(log);
  this.writeInternal({type:"process_started",startedAt,nodeMajor:Number(process.versions.node.split(".")[0])},true);
  this.histogram.enable();this.timer=setInterval(()=>this.sample(),SAMPLE_MS);this.timer.unref();process.once("exit",this.onExit);this.cleanup();
 }
 private logName(started:string,segment:number){return `run-${started.replace(/[:.]/g,"-")}-${this.runId}.${String(segment).padStart(3,"0")}.jsonl`;}
 private open(name:string){this.fd=openSync(join(this.directory,"runs",name),"a",0o600);this.bytes=statSync(join(this.directory,"runs",name)).size;}
 private recover():void {
  for(const file of readdirSync(join(this.directory,"active")).filter(name=>name.endsWith(".json"))){
   const path=join(this.directory,"active",file);let marker:Marker;
   try {marker=JSON.parse(readFileSync(path,"utf8"));if(marker.version!==1||!Number.isSafeInteger(marker.pid)||typeof marker.processStart!=="string"||typeof marker.log!=="string"||!/^[a-zA-Z0-9_.-]+$/.test(marker.log))continue;}catch{continue;}
   if(live(marker))continue;
   try {const target=join(this.directory,"runs",marker.log);writeFileSync(target,JSON.stringify({version:1,at:new Date().toISOString(),sequence:null,type:"process_interrupted",runId:marker.runId,status:"interrupted",detectedByRunId:this.runId})+"\n",{flag:"a",mode:0o600});const fd=openSync(target,"r");try{fsyncSync(fd);}finally{closeSync(fd);}}catch{}
   try {renameSync(path,join(this.directory,"active",`${marker.runId}.interrupted`));}catch{}
  }
 }
 emit(event:DiagnosticEvent):void {
  if(this.closed)return;const clean:Record<string,unknown>={};
  for(const [key,value] of Object.entries(event)){
   if(!fields.has(key)||value===undefined)continue;
   if(key==="error"){if(safeError(value)){const e=value as SafeDiagnosticError;clean[key]={name:["Error","TypeError","RangeError","SyntaxError","AggregateError"].includes(e.name)?e.name:"Error",category:e.category,fingerprint:e.fingerprint,summary:errorSummaries[e.category],...(Number.isInteger(e.statusCode)&&e.statusCode!>=100&&e.statusCode!<=599?{statusCode:e.statusCode}:{}),frames:[...e.frames],...(e.limitBoundary&&['answer','reasoning','frame','wire','body'].includes(e.limitBoundary)?{limitBoundary:e.limitBoundary}:{})};}continue;}
   if(typeof value==="number"){if(Number.isFinite(value)&&value>=0)clean[key]=value;continue;}
   if(typeof value==="boolean"||value===null){clean[key]=value;continue;}
   if(typeof value!=="string")continue;
   if(identifiers.has(key)){clean[key]=key==="sessionId"?`s-${createHash("sha256").update(value).digest("hex").slice(0,16)}`:/^[a-zA-Z0-9_-]{1,128}$/.test(value)?value:"unknown";continue;}
   if(key==="toolName"){if(/^[a-z][a-z0-9_-]{0,62}$/.test(value))clean[key]=value;continue;}
   if(stringValues[key]?.has(value))clean[key]=value;
  }
  if(typeof clean.type!=="string")return;
  this.track(clean);this.writeInternal(clean,String(clean.type).endsWith("failed"));
 }
 private track(event:Record<string,unknown>):void {
  const type=String(event.type),id=String(event.toolId??event.providerId??event.decisionId??event.turnId??"");
  if(type.endsWith("_started")){if(id)this.outstanding.set(`${type.slice(0,-8)}:${id}`,{type,turnId:event.turnId,providerId:event.providerId});this.currentStep=type;}
  else if(type.endsWith("_completed")||type.endsWith("_failed")||type==="provider_response_received"){
   const base=type==="provider_response_received"?"provider_request":type.replace(/_(?:completed|failed)$/,"");if(id)this.outstanding.delete(`${base}:${id}`);
   for(const [key,span] of this.outstanding){
    if((base==="turn"&&event.turnId&&span.turnId===event.turnId)||(base==="provider_call"&&event.providerId&&span.providerId===event.providerId))this.outstanding.delete(key);
   }
   this.lastCompleteStep=type;this.currentStep=[...this.outstanding.values()].at(-1)?.type??"idle";
  }
 }
 private writeInternal(event:Record<string,unknown>,durable=false):void {
  try {const line=JSON.stringify({version:1,at:new Date().toISOString(),sequence:++this.sequence,runId:this.runId,pid:process.pid,...event})+"\n";if(Buffer.byteLength(line)>16_384)return;if(this.bytes+Buffer.byteLength(line)>SEGMENT_BYTES)this.rotate();writeSync(this.fd,line);this.bytes+=Buffer.byteLength(line);this.pendingSync++;if(durable||this.pendingSync>=16){fsyncSync(this.fd);this.pendingSync=0;}}catch{/* Recorder failure is isolated from user work. */}
 }
 private rotate():void {try{fsyncSync(this.fd);closeSync(this.fd);const name=this.logName(this.marker.startedAt,++this.segment);this.open(name);this.marker={...this.marker,log:name};const temp=`${this.active}.${randomUUID()}.tmp`;writeFileSync(temp,JSON.stringify(this.marker),{flag:"wx",mode:0o600});renameSync(temp,this.active);this.cleanup();}catch{}}
 private sample():void {const memory=process.memoryUsage();this.writeInternal({type:"process_sample",rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,heapTotalBytes:memory.heapTotal,externalBytes:memory.external,arrayBuffersBytes:memory.arrayBuffers,eventLoopMeanMs:Number.isFinite(this.histogram.mean)?this.histogram.mean/1e6:0,eventLoopP99Ms:this.histogram.percentile(99)/1e6,eventLoopMaxMs:this.histogram.max/1e6,outstanding:this.outstanding.size,currentStep:this.currentStep,lastCompleteStep:this.lastCompleteStep});this.histogram.reset();}
 private cleanup():void {
  try {
   const activeRoot=join(this.directory,"active"),protectedLogs=new Set<string>();
   for(const name of readdirSync(activeRoot).filter(name=>name.endsWith(".json"))){
    try {const marker=JSON.parse(readFileSync(join(activeRoot,name),"utf8")) as Marker;if(marker.version===1&&typeof marker.log==="string")protectedLogs.add(marker.log);}catch{}
   }
   const root=join(this.directory,"runs"),files=readdirSync(root).filter(name=>/^run-.*\.jsonl$/.test(name)&&!protectedLogs.has(name)).map(name=>({name,size:statSync(join(root,name)).size,mtime:statSync(join(root,name)).mtimeMs})).sort((a,b)=>a.mtime-b.mtime);
   let total=files.reduce((n,v)=>n+v.size,0);
   while(files.length>MAX_FILES||total>TOTAL_BYTES){const old=files.shift();if(!old)break;rmSync(join(root,old.name));total-=old.size;}
   const markers=readdirSync(activeRoot).filter(name=>name.endsWith(".interrupted")).map(name=>({name,mtime:statSync(join(activeRoot,name)).mtimeMs})).sort((a,b)=>a.mtime-b.mtime);
   while(markers.length>MAX_FILES)rmSync(join(activeRoot,markers.shift()!.name));
  }catch{/* Concurrent rotation/removal is harmless; retry at the next rotation. */}
 }
 close(status="completed"):void {if(this.closed)return;this.closed=true;clearInterval(this.timer);this.histogram.disable();process.off("exit",this.onExit);try{this.writeInternal({type:"process_completed",status,lastCompleteStep:this.lastCompleteStep,currentStep:this.currentStep,outstanding:this.outstanding.size},true);fsyncSync(this.fd);closeSync(this.fd);}catch{}try{rmSync(this.active);this.cleanup();}catch{}}
}

const recorders=new Map<string,Recorder>();
function recorder(tools:Tools):Recorder {let value=recorders.get(tools.root);if(!value){value=new Recorder(tools);recorders.set(tools.root,value);}return value;}
export function onLaunch(tools:Tools):void {try{recorder(tools);}catch{/* Diagnostics startup cannot fail Augment. */}}
export const extensions={diagnostics:(tools:Tools):DiagnosticsRecorder|undefined=>{try{return recorder(tools);}catch{return undefined;}}};
