import {A2AClient} from './client.ts';
import {loadA2AConfig,type A2AConfig} from './config.ts';
/** Service-owned read-only ingestion. No model, task admission, send, receipt ACK or replay.
 * UI reads never cause network activity. Reload/restart simply resumes durable cursors. */
export function startPassiveSync(root:string,config?:A2AConfig,environment:NodeJS.ProcessEnv=process.env){
 let stopped=false,running:Promise<void>|undefined,client:A2AClient|undefined,signature='';
 const tick=async()=>{
  try{
   const settings=config??loadA2AConfig(root),next=JSON.stringify(settings);
   if(!settings.enabled){client?.close();client=undefined;signature='';return;}
   if(next!==signature){client?.close();client=undefined;client=new A2AClient(root,settings,environment,2000);signature=next;}
   for(const peer of Object.keys(settings.peers)){if(stopped)break;try{await client!.syncFullMessages(peer);}catch{/* Unknown/unavailable is not permission to retry work. */}}
  }catch{/* Disabled or unavailable local settings; no authority inferred. */}
 };
 const run=()=>{if(!stopped&&!running)running=tick().finally(()=>{running=undefined;});};
 const timer=setInterval(run,1000);timer.unref();run();
 return {async close(){stopped=true;clearInterval(timer);await running;client?.close();}};
}
