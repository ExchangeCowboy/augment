import {vaultScopeEnabled,legacyVaultSettings} from './capability.ts';
import type {Tools} from '../../app/tools.ts';
import type {PrivateProcessInput} from '../../app/process-input.ts';
import {Vault,text,vaultError} from './store.ts';
export type InputReference={reference:{id:string;revision:number};target:string;channel:'stdin';prompt?:{stream:'stdout'|'stderr';text:string}};
export class PrivateInputRejected extends Error {readonly code='PRIVATE_INPUT_REJECTED';constructor(){super('Private input reference, destination, revision or channel rejected before process launch; no command executed.');}}
/** Validate metadata before decrypting. Values remain within the consumer callback. */
export async function withPrivateInput<T>(tools:Tools,input:unknown,target:string,username:string|undefined,work:(steps:PrivateProcessInput[],valid:()=>boolean)=>Promise<T>,existing?:Vault):Promise<T>{
 if(input===undefined)return work([],()=>true);
 let refs:InputReference[];
 try{
 if(!vaultScopeEnabled(tools,'full')&&!vaultScopeEnabled(tools,'lite','ssh-exec'))throw vaultError();
 if(!Array.isArray(input)||!input.length||input.length>4)throw vaultError();
 refs=input.map((r:any,index)=>{
  if(!r||Object.keys(r).some(k=>!['reference','target','channel','prompt'].includes(k))||r.channel!=='stdin'||text(r.target)!==target)throw vaultError();
  const ref=r.reference;if(!ref||Object.keys(ref).sort().join(',')!=='id,revision'||!Number.isSafeInteger(ref.revision)||ref.revision<1)throw vaultError();text(ref.id,256);
  if(r.prompt!==undefined){if(!r.prompt||Object.keys(r.prompt).sort().join(',')!=='stream,text'||!['stdout','stderr'].includes(r.prompt.stream))throw vaultError();text(r.prompt.text,512);}else if(index)throw vaultError();
  return r;
 });
 }catch{throw new PrivateInputRejected();}
 const vault=existing??new Vault(tools.root);
 try{
  for(const r of refs){const meta=vault.get(r.reference.id);if(!meta||meta.revision!==r.reference.revision||meta.target!==target||(username!==undefined&&meta.username!==username))throw new PrivateInputRejected();}
  const steps=refs.map(r=>vault.use(r.reference.id,c=>({value:c.password,...(r.prompt?{prompt:r.prompt}:{})})));
  const valid=()=>refs.every(r=>vault.revision(r.reference.id)===r.reference.revision);
  if(!valid())throw vaultError();
  return await work(steps,valid);
 }finally{if(!existing)vault.close();}
}
