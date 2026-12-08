import {selectActionFields} from '../../../../app/action-fields.ts';
import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { loadA2AConfig } from "./config.ts";
import { A2AClient } from "./client.ts";
import { readInbox } from "./inbox.ts";

/** Owner-model tool. Local inbox plus approved outbound operations; no listener. */
export async function execute(tools:Tools,args:Arguments):Promise<ToolResult>{
args=selectActionFields('a2a',args); const actions:Record<string,string[]>={inbox:["action","peer","taskId","limit","offset"],peers:["action"],discover:["action","peer"],send:["action","peer","messageId","text","contextId","taskId","requiredExtension","channel","publicText"],get:["action","peer","taskId"],cancel:["action","peer","taskId"]};
 if(typeof args.action!=="string"||!Object.hasOwn(actions,args.action)||Object.keys(args).some(k=>!actions[args.action as string].includes(k)))throw new Error("Use only documented A2A actions and arguments");
 const config=loadA2AConfig(tools.root);if(!config.enabled)throw new Error("A2A disabled");
 if(args.action==="inbox")return {ok:true,data:readInbox(tools.root,config,args)};
 if(args.action==="peers")return {ok:true,data:Object.values(config.peers).map(p=>({agent_id:p.agent_id,protocol_version:p.protocol_version,channels:p.channels}))};
 if(typeof args.peer!=="string")throw new Error("A2A peer is required");
 const client=new A2AClient(tools.root,config);
 try{
  let data:unknown;
  if(args.action==="discover"){
   const card=await client.discover(args.peer);
   data={name:card.name,description:card.description,version:card.version,capabilities:card.capabilities,skills:card.skills};
  }else if(args.action==="send"){
   if(typeof args.messageId!=="string"||typeof args.text!=="string"||[args.contextId,args.taskId,args.requiredExtension,args.channel,args.publicText].some(v=>v!==undefined&&typeof v!=="string"))throw new Error("A2A send requires stable messageId and bounded text; optional fields must be strings");
   data=await client.send(args.peer,{messageId:args.messageId,text:args.text,contextId:args.contextId as string|undefined,taskId:args.taskId as string|undefined,requiredExtension:args.requiredExtension as string|undefined,channel:args.channel as string|undefined,publicText:args.publicText as string|undefined});
  }else{
   if(typeof args.taskId!=="string")throw new Error("A2A taskId is required");
   data=args.action==="get"?await client.get(args.peer,args.taskId):await client.cancel(args.peer,args.taskId);
  }
  return {ok:true,data};
 }catch{return {ok:false,error:"A2A operation unavailable or rejected. A send may have reached the peer: inspect its durable receipt/status; never change the message ID to retry uncertain work."};}
 finally{client.close();}
}
