import type {Tools} from "../../app/tools.ts";
import type {Entry} from "../../app/types.ts";
export async function onLaunch(tools:Tools):Promise<void>{
 if(!tools.enabled("a2a"))return;
 const {parseA2AConfig}=await import("./tools/a2a/config.ts");
 const {stringify}=await import("../../app/dependencies/toml.ts");
 parseA2AConfig(stringify(tools.toolConfig("a2a") as any));
}
async function inboundSnapshot(tools:Tools):Promise<Entry|undefined>{
    if (!tools.enabled("a2a")) return undefined;
    const unavailable = (): Entry => ({ role: "tool", content: JSON.stringify({
      name: "a2a_inbound_snapshot", ok: false,
      error: "Local inbound snapshot unavailable. Received messages are unknown, not absent. Do not infer delivery or completion; use the owner-local inbox when available."
    }) });
    try {
      const { readInbox } = await import("./tools/a2a/inbox.ts");
      const data = readInbox(tools.root, tools.toolConfig("a2a") as unknown as import("./tools/a2a/config.ts").A2AConfig, { limit: 10 });
      const content = JSON.stringify({ name: "a2a_inbound_snapshot", ok: true, data });
      // A hard whole-entry bound also covers identifiers/metadata and JSON escaping.
      if (content.length > 32000) return unavailable();
      if ((data as { total: number }).total === 0) return undefined;
      return { role: "tool", content };
    } catch { return unavailable(); } // Never expose paths, configs, credentials or raw database errors.
  }
async function command(product:string,data:string,args:any){
 const {runtimeTools}=await import("./context.ts");const tools=runtimeTools(data,product);
 if(!tools.enabled("a2a"))throw Error("A2A mod or tool disabled; enable it and restart Augment.");
 if(args.command==="a2a-reconcile"){const {reconcileCommand}=await import("./cli.ts");return reconcileCommand(data,args.positionals);}
 if(args.command==="serve"){const {serveCommand}=await import("./cli.ts");return serveCommand(product,data,args.demo,tools);}
 const config=tools.toolConfig("a2a");if(!config.backchatter_enabled)throw Error("A2A or Backchatter disabled");
 const {backchatterView,viewerSettings}=await import("./backchatter-cli.ts");const v=viewerSettings(data);
 const stop=new AbortController(),abort=()=>stop.abort();process.once("SIGINT",abort);process.once("SIGTERM",abort);
 try{return await backchatterView(data,{limit:Number(args.recent??v.limit),channel:args.channel??v.channel,peer:args.peer??v.peer,follow:args.follow||v.follow},stop.signal);}finally{process.off("SIGINT",abort);process.off("SIGTERM",abort);}
}
async function configuredService(tools:Tools){return tools.enabled("a2a")&&tools.toolConfig("a2a").inbound_enabled===true;}
async function webSync(tools:Tools){if(!tools.enabled("a2a"))return;const {startPassiveSync}=await import("./tools/a2a/passive-sync.ts");return startPassiveSync(tools.root,tools.toolConfig("a2a") as any);}
async function webIdentity(tools:Tools){
 if(!tools.enabled("a2a"))return;
 const events:typeof import("./tools/a2a/events.ts")=await import("./tools/a2a/events.ts");const value=tools.toolConfig("a2a");events.validateAgentId(value.agent_id);
 const peers=value.peers&&typeof value.peers==='object'&&!Array.isArray(value.peers)?Object.keys(value.peers):[];for(const id of peers)events.validateAgentId(id);
 return {id:value.agent_id,agents:[{id:value.agent_id,self:true},...peers.sort().filter(id=>id!==value.agent_id).map(id=>({id,self:false}))]};
}
async function webCommunication(tools:Tools,query:URLSearchParams){
 if(!tools.enabled("a2a"))return;
 const {communicationPage}=await import("./communication-page.ts");const events:typeof import("./tools/a2a/events.ts")=await import("./tools/a2a/events.ts");
 const identity=tools.toolConfig("a2a");events.validateAgentId(identity.agent_id);
 return communicationPage(tools.root,identity.agent_id,{channels:identity.backchatter_enabled===true&&identity.channels&&typeof identity.channels==='object'?Object.entries(identity.channels).filter(([,c])=>c&&typeof c==='object'&&Array.isArray((c as {members?:unknown}).members)&&((c as {members:string[]}).members).includes(identity.agent_id as string)).map(([id])=>id):[],...(query.has('before')?{before:/^\d{1,16}$/.test(query.get('before')!)?Number(query.get('before')):query.get('before')!}:{}),...(query.has('limit')?{limit:Number(query.get('limit'))}:{}),...(query.has('taskId')?{taskId:query.get('taskId')!}:{})});
}
export const extensions={inboundSnapshot,configuredService,webSync,webIdentity,webCommunication,command};
