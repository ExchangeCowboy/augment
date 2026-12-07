import { join } from "node:path";
import { loadConfig, CONFIG_FILENAME } from "../../app/config.ts";
import { loadA2AConfig } from "./tools/a2a/config.ts";
import { peerProvider } from "./tools/a2a/provider.ts";
import { A2AService } from "./service.ts";
import { configureTemporaryDirectory } from "../../app/paths.ts";
import type { Provider } from "../../app/types.ts";
import { ServiceLock } from "../../app/a2a-session-gate.ts";
import { A2AClient } from "./tools/a2a/client.ts";
import { A2AStore, type State } from "./tools/a2a/store.ts";

/** Owner console only. Never route peer JSON or a model tool here. */
export async function reconcileCommand(root:string,args:string[]):Promise<void> {
 const config=loadA2AConfig(root);if(!config.enabled)throw new Error("A2A disabled");
 const [direction,...fields]=args;
 if(direction==="outbound"&&fields.length===4){
  const lock=new ServiceLock(root);let client:A2AClient|undefined;
  try{client=new A2AClient(root,config);console.log(JSON.stringify(await client.reconcileReceipt(fields[0],fields[1],fields[2],fields[3])));}
  finally{client?.close();lock.close();}
 }else if(direction==="inbound"&&fields.length===3){
  const lock=new ServiceLock(root);let store:A2AStore|undefined;
  try{store=new A2AStore(root,config.agent_id);console.log(JSON.stringify(store.reconcile(fields[0],fields[1] as State,fields[2])));}
  finally{store?.close();lock.close();}
 }else throw new Error("Use a2a-reconcile outbound peer messageId taskId evidence OR inbound taskId terminalState evidence");
}

/** Explicitly labeled offline acceptance provider, never represented as inference. */
function fixtureProvider():Provider {
 let step=0;return {async next(input){
  if(step++===0)return {kind:"tool",tool:"load-skill",arguments:{name:"a2a-task-use"}};
  if(step===2)return {kind:"tool",tool:"task_write",arguments:{name:"offline-fixture.txt",text:"Augment offline A2A runner fixture; no model inference or external action.\n"}};
  const evidence=JSON.parse(input.history.at(-1)!.content);
  return {kind:"reply",message:evidence.ok?"Offline A2A fixture: task-owned file created; no model inference or external action.":"Offline A2A fixture: file creation denied; no model inference or external action."};
 }};
}
export async function serveCommand(productRoot:string,dataRoot:string,demo=false,provided?:import("../../app/tools.ts").Tools):Promise<void> {
 const {runtimeTools}=await import("./context.ts");const tools=provided??runtimeTools(dataRoot,productRoot);
 if(!tools.enabled("a2a"))throw new Error("A2A disabled");
 const config=loadA2AConfig(dataRoot);if(!config.inbound_enabled)throw new Error("Inbound A2A disabled; commission explicit peers/credentials before serve");
 configureTemporaryDirectory(dataRoot);
 const provider=demo?undefined:(await loadConfig(join(dataRoot,"config",CONFIG_FILENAME))).provider;
 const service=new A2AService(dataRoot,config,demo?fixtureProvider:()=>peerProvider(dataRoot,provider!));
 const {gracefulChat}=await import('../../app/update-lifecycle.ts');const receipt=gracefulChat(productRoot);
 let web:import('../../app/webui/server.ts').WebUI|undefined;
 const stop=new AbortController();const shutdown=()=>stop.abort();receipt.input(shutdown);
 process.once("SIGINT",shutdown);process.once("SIGTERM",shutdown);
 try {
  const settings=await loadConfig(join(dataRoot,'config',CONFIG_FILENAME));
  const {providerConfigured}=await import('../../app/config.ts');
  if(settings.webui!==false&&providerConfigured(settings.provider)){const {maybeStartWebUI}=await import('../../app/webui-lifecycle.ts');web=await maybeStartWebUI({root:productRoot,dataRoot,config:settings});}
  const url=await service.listen();console.log(`Augment A2A listening ${url}${demo?" [OFFLINE FIXTURE; NO MODEL INFERENCE]":""}${web?' WebUI: '+web.url:settings.webui===false?' WebUI intentionally disabled.':' WebUI unavailable: configure a provider with augment config.'}`);
  await new Promise<void>(resolve=>{if(stop.signal.aborted)resolve();else stop.signal.addEventListener("abort",()=>resolve(),{once:true});});
 }finally {process.off("SIGINT",shutdown);process.off("SIGTERM",shutdown);try{await Promise.all([service.close(),web?.drain()]);}finally{receipt.close();}}
}
