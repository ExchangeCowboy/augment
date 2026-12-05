import { AccessPolicy } from "../../../../app/access.ts";
import { constants, existsSync, lstatSync, mkdirSync, openSync, closeSync, fstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Entry, Provider, ToolSpec } from "../../../../app/types.ts";
import type { State } from "./store.ts";
import { validateId } from "./events.ts";
import {bootstrapDescription,requireUsageSkills,usageSkills,usageInstructions} from '../../../../app/tool-usage.ts';
import {parseSkill} from '../../../../app/skills.ts';
import {ModRegistry} from '../../../../app/mods.ts';
import {parse} from '../../../../app/dependencies/toml.ts';
import {fileURLToPath} from 'node:url';

const instructions=readFileSync(new URL("./peer-task.md",import.meta.url),"utf8");
export const peerToolSpecs:ToolSpec[]=[
 {name:"task_read",usageSkill:"a2a-task-use",description:"Read a task-owned text file.",parameters:{type:"object",properties:{name:{type:"string"}},required:["name"],additionalProperties:false}},
 {name:"task_write",usageSkill:"a2a-task-use",description:"Create a new task-owned text file; no replacement.",parameters:{type:"object",properties:{name:{type:"string"},text:{type:"string"}},required:["name","text"],additionalProperties:false}}
];
const tools:ToolSpec[]=[...peerToolSpecs.map(tool=>({...tool,description:tool.description+' Required this turn: '+usageInstructions(usageSkills(tool))+'. Reload after guide changes.'})),{name:'load-skill',description:bootstrapDescription+' Restricted reader: only a2a-task-use is available; no owner skill library access.',parameters:{type:'object',properties:{name:{type:'string',enum:['a2a-task-use']}},required:['name'],additionalProperties:false}}];
export interface PeerResult {state:State; text:string}
/** No ordinary Agent/Tools/personality/memory is constructed. Providers must separately
 * enforce their own native capability and instruction boundary before commissioning.
 * This file dispatcher is NOT an OS sandbox for arbitrary provider code. */
export async function runPeerTask(root:string,id:string,text:string,providerFactory:()=>Provider,canceled:()=>boolean,priorHistory?:Entry[],record?:(entry:Entry)=>void):Promise<PeerResult> {
 validateId(id);if(typeof text!=="string"||Buffer.byteLength(text)>64000)throw new Error("Invalid task text");
 if(canceled())return {state:"TASK_STATE_CANCELED",text:"Canceled before execution."};
 const loaded=new Map<string,string>(); // Never restore authorization from prior/compacted history.
 const product=fileURLToPath(new URL('../../../../',import.meta.url));
 const mods=new ModRegistry(join(product,'mods'),join(root,'config'),{readOnly:true});
 const readSettings=(name:string)=>{const file=join(root,'config',name+'.toml');try{const stat=lstatSync(file);if(stat.isSymbolicLink()||!stat.isFile())throw Error('Invalid reader capability settings file.');return parse(readFileSync(file,'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;return {};}};
 const main=readSettings('augment').tools as Record<string,unknown>|undefined;
 // Match ToolRegistry: canonical file wins; legacy is used only when absent.
 const readerFile=existsSync(join(root,'config/load-skill.toml'))?'load-skill':existsSync(join(root,'config/load_skill.toml'))?'load_skill':undefined;
 const readerSettings=readerFile?readSettings(readerFile):{enabled:true};
 if(typeof readerSettings.enabled!=='boolean')throw Error('Tool load-skill: enabled must be true or false.');
 const readerEnabled=mods.toolRoots().some(root=>existsSync(join(root,'load-skill','tool.json')))&&mods.allowsComponent('tools','load-skill')&&readerSettings.enabled&&main?.['load-skill']!==false&&main?.load_skill!==false;
 const load=async(name:string)=>{if(name!=='a2a-task-use')throw Error('Task guide only; owner skills are unavailable.');const skill=parseSkill(readFileSync(new URL('../../skills/a2a-task-use/SKILL.md',import.meta.url),'utf8'));if(skill.name!==name)throw Error('Task guide name mismatch.');return skill;};
 let directory=root;
 for(const part of ["workspace","a2a",id]) {directory=join(directory,part);mkdirSync(directory,{recursive:true,mode:0o700});if(!lstatSync(directory).isDirectory()||lstatSync(directory).isSymbolicLink())throw new Error("Invalid task directory");}
 const history:Entry[]=priorHistory?structuredClone(priorHistory):[{role:"user",content:text}];let provider:Provider|undefined;
 const append=(entry:Entry)=>{record?.(entry);history.push(entry);};
 try {
  if(canceled())return {state:"TASK_STATE_CANCELED",text:"Canceled before execution."};
  provider=providerFactory();
  for(let step=0;step<16;step++) {
   if(canceled())return {state:"TASK_STATE_CANCELED",text:"Stopped between decisions; prior file writes retained."};
   const action=await provider.next({instructions,history:structuredClone(history),tools:structuredClone(tools.filter(tool=>readerEnabled||tool.name!=='load-skill'))});
   if(canceled())return {state:"TASK_STATE_CANCELED",text:"Stopped before the next tool action; prior file writes retained."};
   if(action.kind==="reply") {
    if(typeof action.message!=="string"||Buffer.byteLength(action.message)>64000)throw new Error("Invalid task result");
    return {state:"TASK_STATE_COMPLETED",text:action.message};
   }
   append({role:"assistant",content:JSON.stringify(action)});
   let fd:number|undefined;let result:unknown;
   try {
    const a=action.arguments;
    if(action.tool==='load-skill'){
     if(!readerEnabled)throw Error('Required capability load-skill is disabled; ask the owner to enable the reader and restart.');
     if(Object.keys(a).length!==1||a.name!=='a2a-task-use')throw Error('Only load-skill({"name":"a2a-task-use"}) is available; no owner skill access.');
     let skill;try{skill=await load(a.name);}catch{throw Error('Required usage guide a2a-task-use is missing or invalid. Ask the owner to restore the bundled guide, then call load-skill({"name":"a2a-task-use"}); no task file operation was executed.');}loaded.set(skill.name,skill.hash);append({role:'tool',content:JSON.stringify({ok:true,data:skill})});continue;
    }
    const spec=peerToolSpecs.find(tool=>tool.name===action.tool);if(!spec)throw Error('Unknown task tool.');
    await requireUsageSkills(usageSkills(spec),{readerEnabled,loaded,load});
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
   } catch(error) { result={ok:false,error:error instanceof Error && /load-skill|usage guide|usageSkill/.test(error.message)?error.message:"Task file operation denied or unavailable."}; }
   finally {if(fd!==undefined)closeSync(fd);}
   append({role:"tool",content:JSON.stringify(result)});
  }
  return {state:"TASK_STATE_INPUT_REQUIRED",text:"Decision budget exhausted; explicit continuation required."};
 } finally {await provider?.close?.();}
}
