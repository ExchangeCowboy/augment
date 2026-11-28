import type { Provider } from "../../app/types.ts";
import { ServiceLock, SessionGate } from "../../app/a2a-session-gate.ts";
import { A2AServer } from "./tools/a2a/server.ts";
import { runPeerTask } from "./tools/a2a/runner.ts";
import type { A2AConfig } from "./tools/a2a/config.ts";
import { A2AClient } from "./tools/a2a/client.ts";

/** Lifecycle adapter; no normal owner Agent/Tools/session/personality construction. */
export class A2AService {
 readonly server:A2AServer;
 private lock:ServiceLock;
 private gate:SessionGate;
 private root:string;
 private factory:()=>Provider;
 private running?:Promise<void>;
 private timer?:NodeJS.Timeout;
 private syncTimer?:NodeJS.Timeout;
 private syncing?:Promise<void>;
 private client?:A2AClient;
 private peers:string[];
 private policy:A2AConfig["incoming_policy"];
 private stopping=false;
 private closed=false;
 constructor(root:string,config:A2AConfig,factory:()=>Provider,environment:NodeJS.ProcessEnv=process.env) {
  this.root=root;this.factory=factory;this.policy=config.incoming_policy;this.lock=new ServiceLock(root);this.peers=Object.keys(config.peers);
  try {
   this.gate=new SessionGate(root);
   this.server=new A2AServer(root,config,environment);
   if(this.peers.length)this.client=new A2AClient(root,config,environment,2000);
   this.server.store.recoverInFlight();this.gate.recoverWorker();
   for(const peer of Object.keys(config.peers))for(const task of this.server.store.list(peer))this.server.projectTask(task);
  }catch(e){this.lock.close();throw e;}
 }
 async listen(port?:number):Promise<string> {
  const url=await this.server.listen(port);
  this.timer=setInterval(()=>{void this.step().catch(()=>{this.stopping=true;});},100);
  this.syncTimer=setInterval(()=>{if(!this.stopping&&!this.syncing){this.syncing=this.syncOrigins().finally(()=>{this.syncing=undefined;});}},1000);
  return url;
 }
 private async syncOrigins():Promise<void> {
  if(!this.client)return;
  for(const peer of this.peers){if(this.stopping)return;try{await this.client.syncFullMessages(peer);if(this.server.journal)await this.client.syncJournal(peer,this.server.journal,false);}catch{/* Origin status is persisted as disconnected; never replay task writes. */}}
 }
 async step():Promise<void> {
  if(this.stopping||this.running||!this.gate.claimWorker(this.policy))return;
  const job=this.execute();this.running=job;
  try {await job;}finally{this.running=undefined;this.gate.releaseWorker();}
 }
 private async execute():Promise<void> {
  const store=this.server.store,task=store.claimNext();if(!task)return;
  try {
   const history=store.taskHistory(task.owner,task.id).map(({role,content})=>({role,content}));
   const result=await runPeerTask(this.root,task.id,"",this.factory,()=>this.stopping||store.get(task.owner,task.id).cancelRequested,history,entry=>store.recordDecision(task.id,entry));
   if(result.state==="TASK_STATE_CANCELED"&&!store.get(task.owner,task.id).cancelRequested)store.requestCancel(task.owner,task.id);
   store.finish(task.id,result.state,result.text);
  }catch {
   // Do not return provider diagnostics or private configuration to a peer.
   store.finish(task.id,"TASK_STATE_FAILED","Peer task execution failed; no automatic retry.");
  }
  this.server.projectTask(store.get(task.owner,task.id));
 }
 async close():Promise<void> {
  if(this.closed)return;this.closed=true;this.stopping=true;clearInterval(this.timer);clearInterval(this.syncTimer);
  await this.running;await this.syncing;this.client?.close();await this.server.close();this.gate.close();this.lock.close();
 }
}
