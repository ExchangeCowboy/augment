import { AccessPolicy } from "../../../../app/access.ts";
import { constants, lstatSync, mkdirSync, openSync, closeSync, fstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Entry, Provider, ToolSpec } from "../../../../app/types.ts";
import type { State } from "./store.ts";
import { validateId } from "./events.ts";

const instructions=readFileSync(new URL("./peer-task.md",import.meta.url),"utf8");
const tools:ToolSpec[]=[
 {name:"task_read",description:"Read a task-owned text file.",parameters:{type:"object",properties:{name:{type:"string"}},required:["name"],additionalProperties:false}},
 {name:"task_write",description:"Create a new task-owned text file; no replacement.",parameters:{type:"object",properties:{name:{type:"string"},text:{type:"string"}},required:["name","text"],additionalProperties:false}}
];
export interface PeerResult {state:State; text:string}
/** No ordinary Agent/Tools/personality/memory is constructed. Providers must separately
 * enforce their own native capability and instruction boundary before commissioning.
 * This file dispatcher is NOT an OS sandbox for arbitrary provider code. */
export async function runPeerTask(root:string,id:string,text:string,providerFactory:()=>Provider,canceled:()=>boolean,priorHistory?:Entry[],record?:(entry:Entry)=>void):Promise<PeerResult> {
 validateId(id);if(typeof text!=="string"||Buffer.byteLength(text)>64000)throw new Error("Invalid task text");
 let directory=root;
 for(const part of ["workspace","a2a",id]) {directory=join(directory,part);mkdirSync(directory,{recursive:true,mode:0o700});if(!lstatSync(directory).isDirectory()||lstatSync(directory).isSymbolicLink())throw new Error("Invalid task directory");}
 const history:Entry[]=priorHistory?structuredClone(priorHistory):[{role:"user",content:text}];let provider:Provider|undefined;
 const append=(entry:Entry)=>{record?.(entry);history.push(entry);};
 try {
  if(canceled())return {state:"TASK_STATE_CANCELED",text:"Canceled before execution."};
  provider=providerFactory();
  for(let step=0;step<16;step++) {
   if(canceled())return {state:"TASK_STATE_CANCELED",text:"Stopped between decisions; prior file writes retained."};
   const action=await provider.next({instructions,history:structuredClone(history),tools:structuredClone(tools)});
   if(canceled())return {state:"TASK_STATE_CANCELED",text:"Stopped before the next tool action; prior file writes retained."};
   if(action.kind==="reply") {
    if(typeof action.message!=="string"||Buffer.byteLength(action.message)>64000)throw new Error("Invalid task result");
    return {state:"TASK_STATE_COMPLETED",text:action.message};
   }
   append({role:"assistant",content:JSON.stringify(action)});
   let fd:number|undefined;let result:unknown;
   try {
    const a=action.arguments;
    if(!["task_read","task_write"].includes(action.tool)||!a||typeof a.name!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(a.name)||Object.keys(a).some(k=>!["name",...(action.tool==="task_write"?["text"]:[])].includes(k)))throw new Error("denied");
    const path=join(directory,a.name);
    new AccessPolicy(root).check(path,action.tool==="task_write");
    if(action.tool==="task_write") {
     if(typeof a.text!=="string"||Buffer.byteLength(a.text)>64000)throw new Error("denied");
     fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);writeFileSync(fd,a.text);result={ok:true};
    } else {
     fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);const stat=fstatSync(fd);
     if(!stat.isFile()||stat.size>64000||stat.nlink!==1)throw new Error("denied");result={ok:true,text:readFileSync(fd,"utf8")};
    }
   } catch { result={ok:false,error:"Task file operation denied or unavailable."}; }
   finally {if(fd!==undefined)closeSync(fd);}
   append({role:"tool",content:JSON.stringify(result)});
  }
  return {state:"TASK_STATE_INPUT_REQUIRED",text:"Decision budget exhausted; explicit continuation required."};
 } finally {await provider?.close?.();}
}
