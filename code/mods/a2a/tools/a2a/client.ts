import {modDataDirectory} from "../../../../app/mod-data.ts";
import {teachingResult} from "./teaching-content.ts";
import {FullMessages} from "./full-messages.ts";
import { DatabaseSync } from "node:sqlite";
import {initializeCommunications,recordCommunication,communicationID} from "./communications.ts";
import { mkdirSync, lstatSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import { ClientFactory, JsonRpcTransportFactory, AgentCard, Role, type Task, type SendMessageResult } from "../../dependencies/a2a.ts";
import { approvedUrl, type A2AConfig, type PeerConfig } from "./config.ts";
import { validateAgentId, validateId } from "./events.ts";
import { BACKCHATTER_EXTENSION, Backchatter } from "./backchatter.ts";

export interface SendInput { messageId:string; text:string; contextId?:string; taskId?:string; requiredExtension?:string; channel?:string; publicText?:string }
export interface Delivery { messageId:string; peer:string; delivery:"outcome_unknown"|"received"; taskId?:string; contextId?:string; result?:SendMessageResult }
interface DeliveryRow { peer:string; payload:string; receipt:string }
const MAX_BYTES=1024*1024;
/** Explicit outbound-only adapter. It never starts a listener or automatically retries a write. */
export class A2AClient {
 private db:DatabaseSync;
 readonly full:FullMessages;
 private config:A2AConfig;
 private environment:NodeJS.ProcessEnv;
 private timeoutMs:number;
 private root:string;
 constructor(root:string,config:A2AConfig,environment:NodeJS.ProcessEnv=process.env,timeoutMs=10000){
  if(!config.enabled)throw new Error("A2A disabled");
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)throw new Error("Invalid A2A timeout");
  // Capture approved local configuration; discovery cannot mutate the trust set.
  this.config=structuredClone(config);this.environment=environment;this.timeoutMs=timeoutMs;this.root=root;
  const memory=modDataDirectory(root,"a2a");mkdirSync(memory,{recursive:true,mode:0o700});if(lstatSync(memory).isSymbolicLink())throw new Error("Invalid A2A memory path");
  const file=join(memory,"a2a.db");try{closeSync(openSync(file,"wx",0o600));}catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
  if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw new Error("Invalid A2A database path");
  this.db=new DatabaseSync(file);
  try{this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
   CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS outbound_messages(message_id TEXT PRIMARY KEY,peer TEXT NOT NULL,payload TEXT NOT NULL,receipt TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS outbound_tasks(peer TEXT NOT NULL,task_id TEXT NOT NULL,context_id TEXT NOT NULL,PRIMARY KEY(peer,task_id));
   CREATE TABLE IF NOT EXISTS outbound_reconciliations(message_id TEXT PRIMARY KEY,evidence TEXT NOT NULL,recorded_at TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS outbound_teaching(id TEXT PRIMARY KEY,peer TEXT NOT NULL,payload TEXT NOT NULL);`);
   this.db.prepare("INSERT OR IGNORE INTO metadata VALUES ('local_agent_id',?)").run(config.agent_id);
   if((this.db.prepare("SELECT value FROM metadata WHERE key='local_agent_id'").get() as {value:string}).value!==config.agent_id)throw new Error("A2A database identity mismatch");
   initializeCommunications(this.db,config.agent_id);this.full=new FullMessages(this.db,config);
  }catch(e){this.db.close();throw e;}
 }
 close(){this.db.close();}
 private peer(id:string):PeerConfig { validateAgentId(id);if(!Object.hasOwn(this.config.peers,id))throw new Error("Peer is not approved");return this.config.peers[id]; }
 private async boundedFetch(peer:PeerConfig,input:RequestInfo|URL,init?:RequestInit):Promise<Response>{
  const url=new URL(typeof input==="string"?input:input instanceof URL?input.href:input.url),base=approvedUrl(peer.url);
  if(url.origin!==base.origin || url.username||url.password||url.hash||url.search)throw new Error("Unapproved A2A destination");
  const headers=new Headers(init?.headers);
  // Public cards need no credential; every private request uses only this directed credential.
  if(init?.method==="POST"){
   const token=this.environment[peer.credential_env];if(!token||/[\r\n]/.test(token))throw new Error("Missing peer credential");headers.set("authorization",`Bearer ${token}`);
  }else headers.delete("authorization");
  const deadline=AbortSignal.timeout(this.timeoutMs);
  const signal=init?.signal?AbortSignal.any([deadline,init.signal]):deadline;
  const response=await fetch(url,{...init,headers,redirect:"error",signal});
  if(!response.ok){await response.body?.cancel();throw new Error("A2A HTTP request rejected");}
  if(Number(response.headers.get("content-length"))>MAX_BYTES){await response.body?.cancel();throw new Error("A2A response exceeds bound");}
  const reader=response.body?.getReader();const chunks:Uint8Array[]=[];let size=0;
  try{if(reader)for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>MAX_BYTES)throw new Error("A2A response exceeds bound");chunks.push(next.value);}}
  finally{await reader?.cancel();}
  return new Response(Buffer.concat(chunks),{status:response.status,headers:response.headers});
 }
 async discover(id:string){
  const peer=this.peer(id),base=approvedUrl(peer.url);
  const response=await this.boundedFetch(peer,new URL(".well-known/agent-card.json",base.href.endsWith("/")?base:new URL(base.href+"/")));
  const card=AgentCard.fromJSON(await response.json());
  if(card.name!==peer.agent_id)throw new Error("Agent card identity mismatch");
  const interfaces=card.supportedInterfaces.filter(i=>i.protocolBinding==="JSONRPC"&&i.protocolVersion===peer.protocol_version);
  if(!interfaces.length)throw new Error("Approved A2A protocol is unavailable");
  for(const i of interfaces)if(approvedUrl(i.url).origin!==base.origin)throw new Error("Agent card cannot change approved endpoint origin");
  for(const extension of card.capabilities?.extensions??[])if(extension.required&&(extension.uri!==BACKCHATTER_EXTENSION||!this.config.backchatter_enabled||!peer.channels.length))throw new Error("Unsupported peer-required extension");
  return {...card,supportedInterfaces:interfaces};
 }
 private async connect(id:string,requiredExtension?:string){
  const peer=this.peer(id),card=await this.discover(id);
  if(requiredExtension&&(requiredExtension!==BACKCHATTER_EXTENSION||!this.config.backchatter_enabled||!peer.channels.length))throw new Error("Unsupported local extension");
  if(requiredExtension&&!card.capabilities?.extensions.some(e=>e.uri===requiredExtension))throw new Error("Peer does not support required extension");
  if(card.capabilities?.extensions.some(e=>e.required&&e.uri!==requiredExtension))throw new Error("Peer-required extension must be explicitly activated");
  const factory=new ClientFactory({transports:[new JsonRpcTransportFactory({fetchImpl:(input,init)=>{const headers=new Headers(init?.headers);if(requiredExtension)headers.set("a2a-extensions",requiredExtension);return this.boundedFetch(peer,input,{...init,headers});}})]});
  return factory.createFromAgentCard(card);
 }
 private owned(peer:string,taskId:string){
  this.peer(peer);validateId(taskId);
  const row=this.db.prepare("SELECT context_id FROM outbound_tasks WHERE peer=? AND task_id=?").get(peer,taskId) as {context_id:string}|undefined;
  if(!row)throw new Error("Unknown owned outbound task");return row.context_id;
 }
 private validateArtifacts(peer:string,task:Task):Task {
  for(const artifact of task.artifacts)for(const part of artifact.parts)if(part.content?.$case==="url"){
   try{if(approvedUrl(part.content.value).origin!==approvedUrl(this.peer(peer).url).origin)throw new Error("Unapproved origin");}
   catch{throw new Error("Unapproved artifact reference; no file or external URL was fetched");}
  }
  return task;
 }
 async send(peer:string,input:SendInput):Promise<Delivery>{
  this.peer(peer);validateId(input.messageId);
  if(typeof input.text!=="string"||!input.text.trim()||Buffer.byteLength(input.text)>64000)throw new Error("Invalid bounded task text");
  if(input.contextId){validateId(input.contextId);if(!this.db.prepare("SELECT 1 FROM outbound_tasks WHERE peer=? AND context_id=?").get(peer,input.contextId))throw new Error("Unknown owned outbound context");}
  if(input.taskId){const context=this.owned(peer,input.taskId);if(input.contextId&&context!==input.contextId)throw new Error("Task/context mismatch");}
  if((input.channel===undefined)!==(input.publicText===undefined))throw new Error("Shared communication requires both channel and deliberate publicText");
  if(input.channel&&(!this.config.backchatter_enabled||!this.peer(peer).channels.includes(input.channel)))throw new Error("Backchatter channel unavailable");
  if(input.requiredExtension&&(!input.channel||input.requiredExtension!==BACKCHATTER_EXTENSION))throw new Error("Extension requires its implemented shared-message shape");
  const payload=JSON.stringify([input.text,input.contextId??"",input.taskId??"",input.requiredExtension??"",input.channel??"",input.publicText??""]);
  const existing=this.db.prepare("SELECT * FROM outbound_messages WHERE message_id=?").get(input.messageId) as unknown as DeliveryRow|undefined;
  if(existing){if(existing.peer!==peer||existing.payload!==payload)throw new Error("Message ID already bound to different payload/peer");return JSON.parse(existing.receipt);}
  const client=await this.connect(peer,input.channel?BACKCHATTER_EXTENSION:input.requiredExtension);
  const unknown:Delivery={messageId:input.messageId,peer,delivery:"outcome_unknown"};
  // Persist uncertainty BEFORE the network side effect. A crash or lost reply cannot authorize replay.
  const admission=this.db.prepare("INSERT OR IGNORE INTO outbound_messages VALUES (?,?,?,?)").run(input.messageId,peer,payload,JSON.stringify(unknown));
  if(!admission.changes){
   const duplicate=this.db.prepare("SELECT * FROM outbound_messages WHERE message_id=?").get(input.messageId) as unknown as DeliveryRow;
   if(duplicate.peer!==peer||duplicate.payload!==payload)throw new Error("Message ID already bound to different payload/peer");
   return JSON.parse(duplicate.receipt);
  }
  try{
   let publicEvent;
   if(input.channel){const journal=new Backchatter(this.root,this.config.agent_id,this.config.channels);try{publicEvent=journal.publish({messageId:input.messageId,channel:input.channel,recipient:peer,conversation:input.contextId??input.messageId,kind:"request",text:`@${peer} Shared request.`,responseRequired:true});}finally{journal.close();}}
   // The durable outbound attempt retains uncertainty privately. Do not expose a
   // finalized immutable shared request until its receipt/task binding commits.
   const result=await client.sendMessage({tenant:"",metadata:undefined,message:{messageId:input.messageId,contextId:input.contextId??"",taskId:input.taskId??"",role:Role.ROLE_USER,parts:[{content:{$case:"text",value:input.text},metadata:undefined,filename:"",mediaType:"text/plain"}],metadata:publicEvent?{backchatter:publicEvent,channel_text:input.publicText}:undefined,extensions:publicEvent?[BACKCHATTER_EXTENSION]:input.requiredExtension?[input.requiredExtension]:[],referenceTaskIds:[]},configuration:{returnImmediately:true,acceptedOutputModes:["text/plain","application/json"],taskPushNotificationConfig:undefined,historyLength:20}});
   const task="id" in result?result as Task:undefined;
   if(task){validateId(task.id);validateId(task.contextId);this.validateArtifacts(peer,task);}
   const receipt:Delivery={...unknown,delivery:"received",...(task?{taskId:task.id,contextId:task.contextId}:{}),result};
   this.db.exec("BEGIN IMMEDIATE");try{
    if(task)this.db.prepare("INSERT OR IGNORE INTO outbound_tasks VALUES (?,?,?)").run(peer,task.id,task.contextId);
    this.db.prepare("UPDATE outbound_messages SET receipt=? WHERE message_id=?").run(JSON.stringify(receipt),input.messageId);
    if(input.channel){this.full.publish({id:"channel-request:"+input.messageId,recipient:peer,kind:"request",taskId:task?.id??input.taskId??null,text:input.publicText!,channel:input.channel});
     this.db.prepare("UPDATE communications SET at=(SELECT at FROM communications WHERE id=?) WHERE id=?").run("out:"+input.messageId,"channel-request:"+input.messageId);}
    this.db.exec("COMMIT");
   }catch(e){this.db.exec("ROLLBACK");throw e;}
   if(task)this.observe(peer,task);return receipt;
  }catch{recordCommunication(this.db,{id:"send-error:"+input.messageId,sender:this.config.agent_id,recipient:peer,kind:"error",taskId:input.taskId??null,text:"SendMessage outcome unknown; no automatic replay."});return unknown;}
 }
 /** Local-owner recovery only; not a model tool or peer operation. The candidate
  * task ID comes from destination inspection, never a new SendMessage attempt. */
 async reconcileReceipt(peer:string,messageId:string,taskId:string,evidence:string):Promise<Delivery>{
  this.peer(peer);validateId(messageId);validateId(taskId);
  if(typeof evidence!=="string"||!evidence.trim()||evidence.length>4000)throw new Error("Reconciliation evidence required");
  const row=this.db.prepare("SELECT * FROM outbound_messages WHERE message_id=?").get(messageId) as unknown as DeliveryRow|undefined;
  if(!row||row.peer!==peer)throw new Error("Unknown owned outbound message");
  const previous=JSON.parse(row.receipt) as Delivery;if(previous.delivery!=="outcome_unknown")throw new Error("Receipt is not uncertain");
  const [text,context,priorTask,extension,channel,publicText]=JSON.parse(row.payload) as string[];
  const task=await(await this.connect(peer,channel?BACKCHATTER_EXTENSION:extension||undefined)).getTask({tenant:"",id:taskId,historyLength:20});
  validateId(task.contextId);
  if(task.id!==taskId||(context&&task.contextId!==context)||(priorTask&&taskId!==priorTask)||!task.history.some(m=>m.messageId===messageId&&m.role===Role.ROLE_USER&&m.contextId===task.contextId&&m.taskId===task.id&&m.parts.length===1&&m.parts[0].content?.$case==="text"&&m.parts[0].content.value===text))throw new Error("Remote receipt evidence does not match owned message");
  this.validateArtifacts(peer,task);
  const receipt:Delivery={messageId,peer,delivery:"received",taskId,contextId:task.contextId,result:task};
  this.db.exec("BEGIN IMMEDIATE");try{
   const binding=this.db.prepare("SELECT context_id FROM outbound_tasks WHERE peer=? AND task_id=?").get(peer,taskId) as {context_id:string}|undefined;
   if(binding&&binding.context_id!==task.contextId)throw new Error("Conflicting owned task binding");
   const update=this.db.prepare("UPDATE outbound_messages SET receipt=? WHERE message_id=? AND peer=? AND receipt=?").run(JSON.stringify(receipt),messageId,peer,row.receipt);
   if(!update.changes)throw new Error("Receipt changed during reconciliation");
   this.db.prepare("INSERT OR IGNORE INTO outbound_tasks VALUES (?,?,?)").run(peer,taskId,task.contextId);
   this.db.prepare("INSERT INTO outbound_reconciliations VALUES (?,?,?)").run(messageId,evidence,new Date().toISOString());
   if(channel){this.full.publish({id:"channel-request:"+messageId,recipient:peer,kind:"request",taskId,text:publicText,channel});
    this.db.prepare("UPDATE communications SET at=(SELECT at FROM communications WHERE id=?) WHERE id=?").run("out:"+messageId,"channel-request:"+messageId);}
   this.db.exec("COMMIT");
  }catch(e){this.db.exec("ROLLBACK");throw e;}
  return receipt;
 }
 private observe(peer:string,task:Task):Task {
  this.validateArtifacts(peer,task);
  for(const message of task.history){if(message.role!==Role.ROLE_AGENT)continue;const text=message.parts.filter(p=>p.content?.$case==="text").map(p=>p.content!.value).join('\n');recordCommunication(this.db,{id:'remote:'+peer+':'+message.messageId,sender:peer,recipient:this.config.agent_id,kind:'reply',taskId:task.id,text});}
  const text=JSON.stringify({status:task.status,metadata:task.metadata});recordCommunication(this.db,{id:'remote-state:'+communicationID([peer,task.id,text]),sender:peer,recipient:this.config.agent_id,kind:'status',taskId:task.id,text});return task;
 }
 async get(peer:string,taskId:string):Promise<Task>{const context=this.owned(peer,taskId);try{const task=await(await this.connect(peer)).getTask({tenant:"",id:taskId,historyLength:20});if(task.id!==taskId||task.contextId!==context)throw new Error("Remote task ownership mismatch");return this.observe(peer,task);}catch(error){recordCommunication(this.db,{id:'get-error:'+communicationID([peer,taskId,Date.now()]),sender:this.config.agent_id,recipient:peer,kind:'error',taskId,text:'GetTask unavailable or rejected; no automatic replay.'});throw error;}}
 async cancel(peer:string,taskId:string):Promise<Task>{const context=this.owned(peer,taskId);recordCommunication(this.db,{id:'cancel-out:'+taskId,sender:this.config.agent_id,recipient:peer,kind:'cancel',taskId,text:'CancelTask'});try{const task=await(await this.connect(peer)).cancelTask({tenant:"",id:taskId,metadata:undefined});if(task.id!==taskId||task.contextId!==context)throw new Error("Remote task ownership mismatch");return this.observe(peer,task);}catch(error){recordCommunication(this.db,{id:'cancel-error:'+communicationID([peer,taskId,Date.now()]),sender:this.config.agent_id,recipient:peer,kind:'error',taskId,text:'CancelTask outcome unknown; inspect task before retrying.'});throw error;}}
 /** Scoped teaching uses the same directed credentials and bounded transport.
  * Persist before import. A repeated import only reads status, never POSTs work. */
 async teach(peer:string,input:{action:"inspect"|"import"|"status";id:string;bundle?:unknown;channel?:string}):Promise<unknown>{
  this.peer(peer);validateId(input.id);await this.discover(peer);
  if(input.channel&&(!this.config.backchatter_enabled||!this.peer(peer).channels.includes(input.channel)))throw Error("Teaching channel unavailable");
  let request:unknown=input;
  if(input.action==="import"){
   const payload=JSON.stringify(input),row=this.db.prepare("SELECT * FROM outbound_teaching WHERE id=?").get(input.id) as {peer:string;payload:string}|undefined;
   if(row){if(row.peer!==peer||row.payload!==payload)throw new Error("Teaching ID bound to another payload/peer");request={action:"status",id:input.id,...(input.channel?{channel:input.channel}:{})};}
   else {const claim=this.db.prepare("INSERT OR IGNORE INTO outbound_teaching VALUES (?,?,?)").run(input.id,peer,payload);if(!claim.changes)throw new Error("Concurrent import; inspect status, never replay");}
  }
  const text=JSON.stringify(request),exchange=communicationID([peer,input.id,text]);
  this.full.publish({id:"teach-request:"+exchange,recipient:peer,kind:"teaching-request",taskId:input.id,text,channel:input.channel??null});
  try{const response=await this.boundedFetch(this.peer(peer),new URL("teach",this.peer(peer).url),{method:"POST",headers:{"content-type":"application/json","a2a-version":"1.0"},body:text});
   const result=await response.json();recordCommunication(this.db,{id:"teach-result:"+communicationID([exchange,teachingResult(result)]),sender:peer,recipient:this.config.agent_id,kind:"teaching-result",taskId:input.id,text:teachingResult(result)});return result;
  }catch(error){recordCommunication(this.db,{id:"teach-refused:"+exchange,sender:peer,recipient:this.config.agent_id,kind:"teaching-refusal",taskId:input.id,text:"Teaching unavailable or refused; no automatic replay."});throw error;}
 }
 async syncFullMessages(id:string):Promise<void> {
  const peer=this.peer(id);
  for(let page=0;page<16;page++){
   const response=await this.boundedFetch(peer,new URL("communications/sync",peer.url),{method:"POST",headers:{"content-type":"application/json","a2a-version":"1.0"},body:JSON.stringify({after:this.full.cursor(id)})});
   if(!this.full.import(id,await response.json()))break;
  }
 }
 async syncJournal(id:string,journal:Backchatter,includeFull=true):Promise<void> {
  if(!this.config.backchatter_enabled)throw new Error("Backchatter disabled");
  const peer=this.peer(id);if(!peer.channels.length)throw new Error("No approved shared channel");
  try {
   await this.connect(id,BACKCHATTER_EXTENSION);
   const response=await this.boundedFetch(peer,new URL("backchatter/sync",peer.url),{method:"POST",headers:{"content-type":"application/json","a2a-version":"1.0","a2a-extensions":BACKCHATTER_EXTENSION},body:JSON.stringify({after:journal.fetched(id),limit:100})});
   journal.importBatch(id,await response.json());if(includeFull)await this.syncFullMessages(id);
  }catch(e){journal.disconnected(id);throw e;}
 }
}
