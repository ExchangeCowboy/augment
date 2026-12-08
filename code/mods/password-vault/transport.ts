import {vaultScopeEnabled,legacyVaultSettings} from './capability.ts';
import {hkdfSync,randomUUID} from 'node:crypto';
import type {Tools} from '../../app/tools.ts';
import {Vault,seal,unseal,vaultError,digest,copiedID} from './store.ts';
import {parseA2AConfig,approvedUrl} from '../a2a/tools/a2a/config.ts';
import {stringify} from '../../app/dependencies/toml.ts';
import {VaultDiagnostic,diagnosticResult} from './diagnostics.ts';
export const EXTENSION='urn:augment:password-vault:1';
function key(token:string){if(!token||token.length<12)throw vaultError();return Buffer.from(hkdfSync('sha256',token,'augment-password-vault-v1','authenticated-runtime-transfer',32));}
function binding(sender:string,recipient:string){return JSON.stringify([EXTENSION,sender,recipient]);}
async function boundedJSON(response:Response){
 if(!response.ok){await response.body?.cancel();throw vaultError();}
 const reader=response.body!.getReader();let size=0;const chunks:Uint8Array[]=[];
 try{for(;;){const n=await reader.read();if(n.done)break;size+=n.value.length;if(size>128000)throw vaultError();chunks.push(n.value);}}finally{await reader.cancel();}
 return JSON.parse(Buffer.concat(chunks).toString());
}
function config(tools:Tools){if(!tools.enabled('a2a'))throw vaultError();return parseA2AConfig(stringify(tools.toolConfig('a2a') as any));}
export async function receive(tools:Tools,peer:string,body:string,environment:NodeJS.ProcessEnv){
 if(!vaultScopeEnabled(tools,'full'))throw vaultError();
 const c=config(tools),ref=c.peers[peer]?.inbound_credential_env,k=key(ref?environment[ref]??'':'');
 const aad=binding(peer,c.agent_id);const envelope=JSON.parse(body);if(envelope.version!==1||typeof envelope.sealed!=='string')throw vaultError();
 const decoded=unseal(k,envelope.sealed,aad),input=decoded.input,settings=legacyVaultSettings(tools,'password-vault'),managers=settings.managers;
 if(!Array.isArray(managers)||!managers.every(x=>typeof x==='string'&&Object.hasOwn(c.peers,x)))throw vaultError();
 const v=new Vault(tools.root);try{let result:unknown;try{result=v.receive(peer,c.agent_id,input,managers.includes(peer));}catch(error){const denied=diagnosticResult(error);if(!denied||denied.data.code!=='REMOTE_MANAGEMENT_NOT_AUTHORIZED')throw error;result=denied;}return {version:1,sealed:seal(k,{request:digest(input),challenge:decoded.challenge,result},aad+':response')};}finally{v.close();k.fill(0);}
}
/** Authenticated encrypted side channel. Never sends credential material via tasks or observers. */
export async function remote(tools:Tools,peer:string,action:'list'|'get'|'teach'|'delete',id?:string,sourceID?:string,environment:NodeJS.ProcessEnv=process.env,expected?:number){
 const c=config(tools),p=c.peers[peer];if(!p)throw vaultError();const base=approvedUrl(p.url),token=environment[p.credential_env]??'',k=key(token),aad=binding(c.agent_id,peer);
 async function request(input:any){
  const challenge=randomUUID();
  const response=await fetch(new URL('password-vault',base),{method:'POST',headers:{authorization:'Bearer '+token,'a2a-version':'1.0','content-type':'application/json'},redirect:'error',signal:AbortSignal.timeout(10000),body:JSON.stringify({version:1,sealed:seal(k,{input,challenge},aad)})});
  const envelope=await boundedJSON(response),out=unseal(k,envelope.sealed,aad+':response');if(envelope.version!==1||out.request!==digest(input)||out.challenge!==challenge)throw vaultError();if(out.result?.ok===false&&out.result?.data?.code==='REMOTE_MANAGEMENT_NOT_AUTHORIZED'&&out.result?.data?.outcome==='not_applied')throw new VaultDiagnostic('REMOTE_MANAGEMENT_NOT_AUTHORIZED');return out.result;
 }
 const common={sender:c.agent_id,recipient:peer};const v=new Vault(tools.root);let confirmationStarted=false;
 try {
  const cardResponse=await fetch(new URL('.well-known/agent-card.json',base),{redirect:'error',signal:AbortSignal.timeout(10000)});
  const card=await boundedJSON(cardResponse);
  if(card.name!==peer||!card.capabilities?.extensions?.some((e:any)=>e.uri===EXTENSION))throw vaultError();
  if(action==='list')return await request({...common,action});
  const target=id??copiedID(c.agent_id,sourceID!);
  const query={...common,action:'get',id:target,...(sourceID?{source_id:sourceID}:{})};
  if(action==='get')return await request(query);
  const source=sourceID?v.get(sourceID):undefined;if(action==='teach'&&!source)throw vaultError();
  // Persist the original expected recipient revision and exact encrypted outgoing payload.
  // Retry after a lost receipt uses the same operation, never a new unconditional write.
  if(action==='delete'&&(!Number.isSafeInteger(expected)||Number(expected)<1))throw vaultError();
  const operation=digest([peer,action,target,source?.id??null,source?.revision??null,expected??null]);
  const current=await request(query);
  const input=v.outgoing(operation,()=>{
   if(source&&v.get(source.id)?.revision!==source.revision)throw vaultError();
   return {...common,action,id:target,operation,expected:action==='delete'?expected:current.revision,...(source?{source_id:source.id,source_revision:source.revision,credential:v.use(source.id,x=>x)}:{})};
  });
  const result=await request(input);
  // A denial of the later readback says nothing about the preceding write's effects.
  confirmationStarted=true;
  const readback=await request(query);
  if(action==='delete'){if(readback.entry!==null)throw vaultError();return {id:target,deleted:true,verified:true};}
  if(!result.entry||JSON.stringify(result.entry)!==JSON.stringify(readback.entry))throw vaultError();return {entry:readback.entry,verified:true};
 }catch(error){if(error instanceof VaultDiagnostic)throw confirmationStarted?new VaultDiagnostic(error.code,'unknown'):error;throw vaultError();}finally{v.close();k.fill(0);}
}
