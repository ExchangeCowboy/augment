import {randomUUID} from 'node:crypto';
import type {PrivatePrompt} from '../tools.ts';

type Pending={prompt:PrivatePrompt&{id:string};finish:(value:unknown)=>void};
/** Ephemeral owner channel only: never persisted, projected into activity or sent to a provider. */
export function privateEntry(signal:AbortSignal){
 let pending:Pending|undefined;
 return {
  view:()=>pending?.prompt??null,
  ask<T>(prompt:PrivatePrompt):Promise<T>{
   if(signal.aborted)return Promise.resolve(undefined as T);
   if(pending)throw Error('Private entry already pending');
   return new Promise<T>(resolve=>{
    const finish=(value:unknown)=>{signal.removeEventListener('abort',cancel);pending=undefined;resolve(value as T);};
    const cancel=()=>finish(undefined);
    pending={prompt:{...prompt,id:randomUUID()},finish};
    signal.addEventListener('abort',cancel,{once:true});
   });
  },
  answer(value:Record<string,unknown>){
   if(!pending||signal.aborted||value.id!==pending.prompt.id) return 409;
   if(value.cancel===true){if(Object.keys(value).sort().join(',')!=='cancel,id')return 400;pending.finish(undefined);return 200;}
   if(pending.prompt.kind==='credentials'){
    const valid=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=8192&&!/[\x00-\x1f\x7f]/.test(v);
    if(Object.keys(value).sort().join(',')!=='id,password,username'||!valid(value.username)||!valid(value.password))return 400;
    pending.finish({username:value.username,password:value.password});
   }else{
    if(Object.keys(value).sort().join(',')!=='confirm,id'||value.confirm!=='yes')return 400;
    pending.finish(true);
   }
   return 200;
  },
 };
}
