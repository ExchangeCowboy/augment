import {modDataDirectory} from "../../../../app/mod-data.ts";
import {teachingResult} from "./teaching-content.ts";
import {DatabaseSync} from "node:sqlite";
import {FullMessages} from "./full-messages.ts";
import {recordCommunication,communicationID} from "./communications.ts";
import { createServer, type Server } from "node:http";
import { timingSafeEqual, createHash } from "node:crypto";
import { AgentCard, Task, TaskState, JsonRpcTransportHandler, ServerCallContext, type A2ARequestHandler } from "../../dependencies/a2a.ts";
import { A2AStore, type DurableTask } from "./store.ts";
import type { A2AConfig } from "./config.ts";
import { Backchatter, BACKCHATTER_EXTENSION } from "./backchatter.ts";
import { validateEvent, shouldEnqueue, type ChannelEvent } from "./events.ts";

import { join } from "node:path";
import {runtimeTools} from "../../context.ts";

/** Explicit transport only. Worker startup and recovery are owned by a2a-service. */
export class A2AServer {
 readonly store:A2AStore;
 readonly full:FullMessages;
 private fullDB:DatabaseSync;
 readonly journal?:Backchatter;
 private server:Server;
 private config:A2AConfig;
 private environment:NodeJS.ProcessEnv;
 private card:ReturnType<typeof AgentCard.fromJSON>;
 private closed=false;
 constructor(root:string,config:A2AConfig,environment:NodeJS.ProcessEnv=process.env) {
  if(!config.enabled||!config.inbound_enabled)throw new Error("Inbound A2A disabled");
  const tools=runtimeTools(root);
  this.config=structuredClone(config);this.environment=environment;
  this.store=new A2AStore(root,config.agent_id);
  this.fullDB=new DatabaseSync(join(modDataDirectory(root,"a2a"),"a2a.db"));this.full=new FullMessages(this.fullDB,config);
  if(config.backchatter_enabled)this.journal=new Backchatter(root,config.agent_id,config.channels);
  this.card=AgentCard.fromJSON({name:config.agent_id,description:"Explicit authenticated peer task service",version:"0.12.0-alpha",supportedInterfaces:[],capabilities:{streaming:false},defaultInputModes:["text/plain"],defaultOutputModes:["text/plain"],skills:[],securitySchemes:{bearer:{httpAuthSecurityScheme:{scheme:"bearer"}}},securityRequirements:[{schemes:{bearer:{scopes:[]}}}]});
  const owner=(c:ServerCallContext)=>{if(!c.user?.isAuthenticated)throw new Error("Authentication required");return c.user.userName;};
  if(this.journal)this.card.capabilities!.extensions=[{uri:BACKCHATTER_EXTENSION,description:"Read-only direct-origin channel replication",required:false,params:undefined}];
  const unsupported=async()=>{throw new Error("Unsupported A2A operation");};
  const handler:A2ARequestHandler={
   getAgentCard:async()=>this.card,getAuthenticatedExtendedAgentCard:unsupported,
   sendMessage:async(p,c)=>{
    const peer=owner(c),m=p.message;
    if(p.tenant||!m||m.role!==1||m.parts.length!==1||m.parts[0].content?.$case!=="text"||m.referenceTaskIds.length||p.metadata||p.configuration?.taskPushNotificationConfig)throw new Error("Unsupported message shape or extension");
    let publicEvent:ChannelEvent|undefined;
    if(m.extensions.length||m.metadata){
     if(!this.journal||m.extensions.length!==1||m.extensions[0]!==BACKCHATTER_EXTENSION||!m.metadata||Object.keys(m.metadata).some(k=>!["backchatter","channel_text"].includes(k))||!m.metadata.backchatter||m.metadata.channel_text!==undefined&&(typeof m.metadata.channel_text!=="string"||!m.metadata.channel_text.isWellFormed()||Buffer.byteLength(m.metadata.channel_text)>64000))throw new Error("Unsupported extension");
     const authority={authenticatedPeerId:peer,localAgentId:this.config.agent_id,route:"direct" as const};publicEvent=validateEvent(m.metadata.backchatter,authority);
     if(publicEvent.message_id!==m.messageId||!shouldEnqueue(publicEvent,authority)||!this.config.peers[peer].channels.includes(publicEvent.channel_id)||!this.config.channels[publicEvent.channel_id]?.members.includes(publicEvent.recipient_agent_id))throw new Error("Unauthorized addressed event");
     this.journal.checkOrigin(publicEvent);
    }
    const task=this.store.admitStandard(peer,{id:m.messageId,text:m.parts[0].content.value,...(m.contextId?{contextId:m.contextId}:{}),...(m.taskId?{taskId:m.taskId}:{}),...(publicEvent?{publicEvent,publicText:m.metadata?.channel_text as string|undefined}:{})});
    this.projectTask(task);const receipt=this.view(task);this.store.recordWire(peer,"receipt",task.id,JSON.stringify(Task.toJSON(receipt)));return receipt;
   },
   getTask:async(p,c)=>{if(p.tenant)throw new Error("Unsupported tenant");return this.view(this.store.get(owner(c),p.id),p.historyLength);},
   cancelTask:async(p,c)=>{
    if(p.tenant)throw new Error("Unsupported tenant");const task=this.store.requestCancel(owner(c),p.id);
    // Queued work has not been claimed. Working cancellation remains intent until
    // the runner returns from its current decision and confirms no action remains.
    if(["TASK_STATE_SUBMITTED","TASK_STATE_INPUT_REQUIRED","TASK_STATE_AUTH_REQUIRED"].includes(task.state)&&task.reconciliation==="clear")this.store.confirmCanceled(task.id);
    const canceled=this.store.get(owner(c),p.id);this.projectTask(canceled);return this.view(canceled);
   },
   listTasks:async(p,c)=>{
    if(p.tenant||p.statusTimestampAfter)throw new Error("Unsupported tenant or timestamp filter");
    const peer=owner(c),size=p.pageSize??50;if(!Number.isSafeInteger(size)||size<1||size>100)throw new Error("Invalid page size");
    const state=p.status?TaskState[p.status]:"",context=p.contextId??"";
    const binding=JSON.stringify([peer,context,state,p.historyLength??0,p.includeArtifacts??false]);
    let offset=0;
    if(p.pageToken){if(p.pageToken.length>1024)throw new Error("Invalid page token");const token=JSON.parse(Buffer.from(p.pageToken,"base64url").toString("utf8"));if(token.binding!==binding||!Number.isSafeInteger(token.offset)||token.offset<0)throw new Error("Invalid page token");offset=token.offset;}
    const page=this.store.page(peer,offset,Math.min(size,10),context,state),tasks:ReturnType<typeof Task.fromJSON>[]=[];let bytes=0;
    for(const task of page.tasks){const view=this.view(task,Math.min(p.historyLength??0,1),p.includeArtifacts??false);bytes+=Buffer.byteLength(JSON.stringify(Task.toJSON(view)));if(bytes>900000&&tasks.length)break;tasks.push(view);}
    const next=offset+tasks.length;
    return {tasks,nextPageToken:next<page.total?Buffer.from(JSON.stringify({binding,offset:next})).toString("base64url"):"",pageSize:tasks.length,totalSize:page.total};
   },
   createTaskPushNotificationConfig:unsupported,getTaskPushNotificationConfig:unsupported,listTaskPushNotificationConfigs:unsupported,deleteTaskPushNotificationConfig:unsupported,
   async *sendMessageStream(){throw new Error("Streaming unsupported");},async *resubscribe(){throw new Error("Streaming unsupported");}
  };
  const transport=new JsonRpcTransportHandler(handler);
  const windows=new Map<string,{start:number;count:number}>();let active=0;
  this.server=createServer(async(req,res)=>{
   res.setHeader("content-type","application/json");res.setHeader("cache-control","no-store");
   if(req.url==="/.well-known/agent-card.json"&&req.method==="GET"){
    try{
     const extension=await tools.mods?.extension<any>("passwordVaultCapability",tools);
     const card=AgentCard.toJSON(this.card) as any;
     if(extension)card.capabilities.extensions=[...(card.capabilities.extensions??[]),extension];
     res.end(JSON.stringify(card));
    }catch{res.writeHead(503);res.end('{"error":"Capabilities unavailable"}');}
    return;
   }
   const peer=this.authenticate(req.headers.authorization);
   if(!peer){res.writeHead(401);res.end('{"error":"Unauthorized"}');return;}
   if(!["/rpc","/backchatter/sync","/communications/sync","/teach","/password-vault"].includes(req.url??"")||req.method!=="POST"){res.writeHead(404);res.end('{}');return;}
   if(req.headers["a2a-version"]!=="1.0"){res.writeHead(400);res.end('{"error":"A2A 1.0 required"}');return;}
   const now=Date.now();let rate=windows.get(peer);if(!rate||now-rate.start>=60000){rate={start:now,count:0};windows.set(peer,rate);}
   if(++rate.count>240||active>=16){res.writeHead(429);res.end('{"error":"Rate limit"}');return;}
   if(Number(req.headers["content-length"])>128000){res.writeHead(413);res.end('{}');return;}
   active++;
   try {
    const chunks:Buffer[]=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>128000){res.writeHead(413);res.end('{}');return;}chunks.push(chunk);}
    if(req.url==="/password-vault"){
     const result=await tools.mods?.extension("passwordVaultReceive",tools,peer,Buffer.concat(chunks).toString("utf8"),this.environment);
     if(!result)throw Error("Extension unavailable");
     res.end(JSON.stringify(result));return;
    }
    if(req.url==="/teach") {
     // Existing directed authentication is not teaching permission. The owner
     // must also have issued an exact local expiring permit. No peer library scan.
     if(!tools.enabled("teach-agent")||!tools.enabled("cortex"))throw Error("Teaching unavailable");
     const {TeachStore}=await import("../../../teach-agent/tools/teach-agent/store.ts");
     const lessons=new TeachStore(root);
     try {
      const raw=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("Invalid teaching input");
      const {channel,...input}=raw;
      if(channel!==undefined&&(typeof channel!=="string"||!this.config.backchatter_enabled||!this.config.peers[peer].channels.includes(channel)||!this.config.channels[channel]?.members.includes(this.config.agent_id)))throw Error("Teaching channel unavailable");
      const exchange=communicationID([peer,input.id,JSON.stringify(raw)]);
      let result:Record<string,any>;
      try{result=lessons.receive(peer,input,(id,text)=>this.store.admitStandard(peer,{id,text}).id);}
      catch(error){this.full.publish({id:"teach-refused:"+exchange,recipient:peer,kind:"teaching-refusal",taskId:null,channel:null,text:"Teaching unavailable or refused; no effects authorized by this request."});throw error;}
      this.fullDB.prepare("INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at,channel) VALUES (?,?,?,?,?,?,?,?)").run("teach-request:"+exchange,peer,this.config.agent_id,"teaching-request",input.id,JSON.stringify(raw),new Date().toISOString(),channel??null);
      if(typeof result.taskId==="string"){
       if(channel!==undefined&&input.action==='import')this.fullDB.prepare("INSERT OR IGNORE INTO teaching_scopes(task_id,peer,exchange_id,channel,input_id) SELECT ?,?,?,?,id FROM task_history WHERE task_id=? AND kind='input' ORDER BY sequence LIMIT 1").run(result.taskId,peer,input.id,channel,result.taskId);
       const task=this.store.get(peer,result.taskId),history=this.store.taskHistory(peer,task.id).filter(e=>e.kind==="decision"||e.kind==="evidence");
       const evidence:typeof history=[];let bytes=0;
       for(const entry of history.slice(-8)){bytes+=Buffer.byteLength(JSON.stringify(entry));if(bytes>64000)break;evidence.push(entry);}
       result.demonstration={state:task.state,reconciliation:task.reconciliation,result:this.store.result(peer,task.id),evidence,evidence_partial:evidence.length!==history.length};
      }
      // A shared status read is not permission to export a later private revision.
      let visible=result;
      if(channel!==undefined&&typeof result.taskId==='string'){
       const scope=this.fullDB.prepare('SELECT input_id,channel FROM teaching_scopes WHERE task_id=?').get(result.taskId) as {input_id:string;channel:string}|undefined;
       const latest=this.store.taskMessages(peer,result.taskId).at(-1)?.id;
       if(!scope||scope.channel!==channel||scope.input_id!==latest){const {demonstration,...receipt}=result;visible=receipt;}
      }
      this.full.publish({id:"teach-result:"+communicationID([exchange,teachingResult(visible)]),recipient:peer,kind:"teaching-result",taskId:input.id,channel:channel??null,text:teachingResult(visible)});
      res.end(JSON.stringify(result));return;
     }finally{lessons.close();}
    }
    if(req.url==="/communications/sync"){
     const input=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).join(",")!=="after")throw Error("Invalid full-message range");
     res.end(JSON.stringify(this.full.export(peer,input.after)));return;
    }
    if(req.url==="/backchatter/sync") {
     if(!this.journal||!this.config.peers[peer].channels.length)throw new Error("Extension unavailable");
     const input=JSON.parse(Buffer.concat(chunks).toString("utf8"));
     if(!input||typeof input!=="object"||Object.keys(input).some(k=>!["after","limit"].includes(k)))throw new Error("Invalid sync range");
     res.end(JSON.stringify(this.journal.exportBatch(peer,input.after,input.limit)));return;
    }
    const context=new ServerCallContext({requestedVersion:"1.0",user:{isAuthenticated:true,userName:peer}});
    const result=await transport.handle(Buffer.concat(chunks).toString("utf8"),context);
    if(Symbol.asyncIterator in result)throw new Error("Streaming unsupported");
    // SDK error details are not peer-visible: never echo task internals/inputs.
    if(result.error){result.error={code:-32602,message:"A2A operation unavailable or rejected"};this.store.recordWire(peer,"error",null,JSON.stringify(result.error));}
    res.end(JSON.stringify(result));
   } catch {if(!res.headersSent)res.writeHead(400);res.end('{"error":"Invalid or unsupported request"}');}
   finally{active--;}
  });
  this.server.requestTimeout=10000;this.server.headersTimeout=10000;this.server.maxConnections=32;
 }
 private authenticate(header:string|undefined):string|undefined {
  if(typeof header!=="string"||!header.startsWith("Bearer ")||header.length>1024)return;
  const received=Buffer.from(header.slice(7));const matches:string[]=[];
  for(const [id,peer] of Object.entries(this.config.peers)){
   const value=peer.inbound_credential_env?this.environment[peer.inbound_credential_env]:undefined;if(!value||Buffer.byteLength(value)<12)continue;
   const token=Buffer.from(value);if(token.length===received.length&&timingSafeEqual(token,received))matches.push(id);
  }
  return matches.length===1?matches[0]:undefined;
 }
 private view(task:DurableTask,historyLength=8,includeArtifacts=true) {
  if(!Number.isSafeInteger(historyLength)||historyLength<0)throw new Error("Invalid history length");
  const text=includeArtifacts?this.store.result(task.owner,task.id):undefined;
  return Task.fromJSON({id:task.id,contextId:task.contextId,status:{state:task.state},metadata:{cancel_requested:task.cancelRequested,reconciliation:task.reconciliation},history:historyLength===0?[]:this.store.taskHistory(task.owner,task.id,true,Math.min(historyLength,8)).map(m=>({messageId:m.id,contextId:task.contextId,taskId:task.id,role:m.role==="user"?"ROLE_USER":"ROLE_AGENT",parts:[{text:m.content}]})),artifacts:text===undefined?[]:[{artifactId:"result",parts:[{text}]}]});
 }
 /** Idempotent projection of committed shared communication; no private payloads. */
 projectTask(task:DurableTask):void {
  const revision=this.store.taskMessages(task.owner,task.id).at(-1)?.id;
  const lesson=this.fullDB.prepare("SELECT peer,exchange_id,channel,input_id FROM teaching_scopes WHERE task_id=?").get(task.id) as {peer:string;exchange_id:string;channel:string;input_id:string}|undefined;
  if(lesson){
   const rows=this.fullDB.prepare("SELECT h.id,h.content FROM task_history h JOIN communication_inputs i ON i.history_id=h.id WHERE h.task_id=? AND h.kind='response' AND i.input_id=? ORDER BY h.sequence").all(task.id,lesson.input_id) as {id:string;content:string}[];
   for(const row of rows)this.full.publish({id:"teaching-demonstration:"+row.id,recipient:lesson.peer,channel:lesson.channel,kind:"teaching-result",taskId:lesson.exchange_id,text:row.content});
   if(revision===lesson.input_id)this.full.publish({id:"teaching-state:"+communicationID([task.id,task.state]),recipient:lesson.peer,channel:lesson.channel,kind:"status",taskId:lesson.exchange_id,text:task.state});
  }
  const e=this.store.sharedEvent(task.owner,task.id);if(!e||!this.journal)return;
  this.journal.importOrigin(task.owner,[e]);
  const id=(kind:string)=>`event-${createHash("sha256").update(JSON.stringify([kind,e.message_id])).digest("hex")}`;
  this.journal.publish({messageId:id("receipt"),channel:e.channel_id,recipient:task.owner,conversation:e.conversation_id,kind:"receipt",text:`@${task.owner} Durably admitted.`,responseRequired:false,taskId:task.id,inReplyTo:e.message_id});
  // A private continuation does not inherit an earlier channel scope.
  if(revision===e.message_id){
   this.full.publish({id:id("full-receipt"),recipient:task.owner,channel:e.channel_id,kind:"receipt",taskId:task.id,text:"Durably admitted."});
   const rows=this.fullDB.prepare("SELECT h.id,h.content FROM task_history h JOIN communication_inputs i ON i.history_id=h.id WHERE h.task_id=? AND h.kind='response' AND i.input_id=? ORDER BY h.sequence").all(task.id,e.message_id) as {id:string;content:string}[];
   for(const row of rows)this.full.publish({id:"channel-reply:"+row.id,recipient:task.owner,channel:e.channel_id,kind:"reply",taskId:task.id,text:row.content});
   this.full.publish({id:id("full-state-"+task.state+"-"+revision),recipient:task.owner,channel:e.channel_id,kind:"status",taskId:task.id,text:task.state});
  }
  if(revision===e.message_id&&["TASK_STATE_COMPLETED","TASK_STATE_FAILED","TASK_STATE_CANCELED","TASK_STATE_REJECTED","TASK_STATE_INPUT_REQUIRED","TASK_STATE_AUTH_REQUIRED"].includes(task.state))this.journal.publish({messageId:id(`result-${task.state}-${createHash("sha256").update(revision).digest("hex")}`),channel:e.channel_id,recipient:task.owner,conversation:e.conversation_id,kind:"result",text:`@${task.owner} ${task.state.slice(11).toLowerCase()}; inspect authorized task result.`,responseRequired:false,taskId:task.id,inReplyTo:e.message_id});
 }
 async listen(port=this.config.bind_port):Promise<string> {
  if(!["127.0.0.1","::1"].includes(this.config.bind_host))throw new Error("Only explicit loopback service allowed");
  await new Promise<void>((resolve,reject)=>{this.server.once("error",reject);this.server.listen(port,this.config.bind_host,()=>{this.server.off("error",reject);resolve();});});
  const address=this.server.address() as {port:number};const url=`http://${this.config.bind_host==="::1"?"[::1]":this.config.bind_host}:${address.port}/`;
  this.card.supportedInterfaces=[{url:url+"rpc",protocolBinding:"JSONRPC",protocolVersion:"1.0",tenant:""}];return url;
 }
 async close():Promise<void> {if(this.closed)return;this.closed=true;this.server.closeAllConnections();if(this.server.listening)await new Promise<void>(r=>this.server.close(()=>r()));this.journal?.close();this.fullDB.close();this.store.close();}
}
