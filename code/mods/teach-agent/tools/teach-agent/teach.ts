import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { TeachStore, exportTopic } from "./store.ts";
import { A2AClient } from "../../../a2a/tools/a2a/client.ts";
import { loadA2AConfig } from "../../../a2a/tools/a2a/config.ts";

export async function execute(tools:Tools,args:Arguments):Promise<ToolResult>{
 const fields:Record<string,string[]>={permit:["action","peer","id","paths","demonstration"],inspect:["action","peer","id","channel"],send:["action","peer","id","paths","requirements","channel"],status:["action","peer","id","channel"]};
 if(typeof args.action!=="string"||!Object.hasOwn(fields,args.action)||Object.keys(args).some(k=>!fields[args.action as string].includes(k)))throw Error("Use documented teaching actions only");
 if(!tools.enabled("cortex")||!tools.enabled("a2a"))throw Error("Teaching needs enabled Cortex and A2A");
 // Current delivery, not a remembered procedure name, is the prerequisite.
 if (!tools.enabled("load-skill")) throw Error("This operation requires the load-skill reader. Enable it in augment mods and restart; ordinary chat does not require it.");
 const skill=await tools.skills.load("augment-teach");if(tools.loaded.get("augment-teach")!==skill.hash)throw Error("Load the current augment-teach skill this turn first");
 const config=loadA2AConfig(tools.root);
 if(typeof args.peer!=="string"||!Object.hasOwn(config.peers,args.peer)||typeof args.id!=="string")throw Error("Name an approved peer and stable transfer ID");
 if(args.action==="permit"){
  tools.checkAccess(tools.root+"/data/teach-agent/teach.db",true);
  const store=new TeachStore(tools.root);try{return {ok:true,data:store.permit(args.peer,args.id,args.paths,args.demonstration)};}finally{store.close();}
 }
 const client=new A2AClient(tools.root,config);
 try {
  const data=await client.teach(args.peer,{action:args.action==="send"?"import":args.action as "inspect"|"status",id:args.id,...(args.channel!==undefined?{channel:args.channel as string}:{}),...(args.action==="send"?{bundle:exportTopic(tools.root,args.paths,args.requirements)}:{})});
  return {ok:true,data};
 }catch{return {ok:false,error:"Teaching unavailable or rejected. Inspect this exact ID's status before any further action; an import may have happened. Never change the ID to replay uncertain work."};}
 finally{client.close();}
}
