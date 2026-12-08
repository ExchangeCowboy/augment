import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??'.');
const load=async(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Vault}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
const {receive,EXTENSION}=await load('mods/password-vault/transport.ts');
const {stringify}=await load('app/dependencies/toml.ts');
type Stage='preflight'|'mutation'|'confirmation'|'none';
async function scenario(action:'teach'|'delete',denial:Stage,failure:'denial'|'network'='denial'){
 const base=mkdtempSync(join(tmpdir(),'vault-remote-outcome-')),sender=join(base,'sender'),receiver=join(base,'receiver');
 const token='synthetic-unit-token-no-real-credential',env={AUGMENT_A2A_OUT:token,AUGMENT_A2A_IN:token};
 const config=(id:string,peer:string)=>({enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:id,bind_host:'127.0.0.1',bind_port:9900,incoming_policy:'isolated_while_interactive',max_workers:1,peers:{[peer]:{agent_id:peer,url:'http://127.0.0.1:9999/',protocol_version:'1.0',credential_env:id==='Sender'?'AUGMENT_A2A_OUT':'AUGMENT_A2A_IN',inbound_credential_env:id==='Sender'?'AUGMENT_A2A_IN':'AUGMENT_A2A_OUT',channels:['test']}},channels:{test:{members:[id,peer]}}});
 for(const root of [sender,receiver]){for(const d of ['config','skills','workspace','memory','identity'])mkdirSync(join(root,d),{recursive:true});writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n');writeFileSync(join(root,'config/mods.toml'),'[mods]\na2a=true\npassword-vault=true\nload-skill=true\n');}
 writeFileSync(join(sender,'config/a2a.toml'),stringify(config('Sender','Receiver')));
 const s=new Vault(sender),r=new Vault(receiver);const credential={title:'Synthetic result composition',target:'process://local',username:'fixture',password:'SYNTHETIC_PRIVATE_SENTINEL'};
 const source=s.save(credential),target=r.save({...credential,title:'Before'});s.close();r.close();
 let calls=0,mutations=0;const stages:Stage[]=['preflight','mutation','confirmation'];
 writeFileSync(join(receiver,'config/a2a.toml'),stringify(config('Receiver','Sender')));const receiverTools=runtimeTools(receiver,product);
 const original=globalThis.fetch,old=process.env.AUGMENT_A2A_OUT;process.env.AUGMENT_A2A_OUT=token;
 globalThis.fetch=(async(url:any,options:any)=>{
  const path=new URL(url).pathname;
  if(path==='/.well-known/agent-card.json')return Response.json({name:'Receiver',capabilities:{extensions:[{uri:EXTENSION}]}});
  assert.equal(path,'/password-vault');calls++;if(calls===2)mutations++;
  if(stages[calls-1]===denial&&failure==='network'&&calls!==2)throw Error('SYNTHETIC_PRIVATE_SENTINEL network failure');
  writeFileSync(join(receiver,'config/password-vault.toml'),stringify({enabled:true,managers:failure==='denial'&&stages[calls-1]===denial?[]:['Sender']}));
  const response=await receive(receiverTools,'Sender',options.body,env);
  if(stages[calls-1]===denial&&failure==='network')throw Error('SYNTHETIC_PRIVATE_SENTINEL lost mutation receipt');
  return Response.json(response);
 }) as typeof fetch;
 try{
  const tools=runtimeTools(sender,product);assert.equal((await tools.execute('load-skill',{name:'vault-use'})).ok,true);
  const result=await tools.execute('vault',action==='delete'?{action:'remote-delete',peer:'Receiver',remote_id:target.id,revision:target.revision}:{action:'teach',peer:'Receiver',id:source.id,remote_id:target.id});
  const check=new Vault(receiver);let after;try{after=check.get(target.id);}finally{check.close();}
  assert.doesNotMatch(JSON.stringify(result),/SYNTHETIC_PRIVATE_SENTINEL/);
  return {result,calls,mutations,after};
 }finally{globalThis.fetch=original;if(old===undefined)delete process.env.AUGMENT_A2A_OUT;else process.env.AUGMENT_A2A_OUT=old;rmSync(base,{recursive:true,force:true});}
}
test('delete: confirmation denial after a successful mutation reports unknown, not not_applied',async()=>{
 const {result,calls,mutations,after}=await scenario('delete','confirmation');
 assert.equal(calls,3,JSON.stringify(result));assert.equal(after,undefined,'the mutation actually committed');assert.equal(mutations,1,'no automatic replay');
 assert.equal(result.ok,false);assert.equal(result.data.code,'REMOTE_MANAGEMENT_NOT_AUTHORIZED');assert.equal(result.data.outcome,'unknown');assert.match(result.error,/confirm|verif/i);assert.match(result.error,/inspect/i);
});
for(const action of ['teach','delete'] as const){
 for(const stage of ['preflight','mutation'] as const)test(`${action}: ${stage} denial remains not_applied`,async()=>{
  const {result,calls,mutations,after}=await scenario(action,stage);
  assert.equal(result.ok,false);assert.equal(result.data.code,'REMOTE_MANAGEMENT_NOT_AUTHORIZED');assert.equal(result.data.outcome,'not_applied');
  assert.equal(after?.title,'Before');assert.equal(after?.revision,1);assert.equal(calls,stage==='preflight'?1:2);assert.equal(mutations,stage==='preflight'?0:1);
 });
 if(action==='teach')test('teach: confirmation denial retains unknown after a committed update',async()=>{
  const {result,calls,mutations,after}=await scenario(action,'confirmation');
  assert.equal(result.ok,false);assert.equal(result.data.code,'REMOTE_MANAGEMENT_NOT_AUTHORIZED');assert.equal(result.data.outcome,'unknown');assert.match(result.error,/confirm|verif/i);
  assert.equal(after?.title,'Synthetic result composition');assert.equal(after?.revision,2);assert.equal(calls,3);assert.equal(mutations,1);
 });
 for(const stage of ['mutation','confirmation'] as const)test(`${action}: ${stage} transport failure preserves uncertainty without replay`,async()=>{
  const {result,calls,mutations,after}=await scenario(action,stage,'network');
  assert.equal(result.ok,false);assert.equal(result.data.code,'VAULT_UNAVAILABLE');assert.equal(result.data.outcome,'unknown');assert.match(result.error,/uncertain/i);
  assert.equal(action==='delete'?after:after?.title,action==='delete'?undefined:'Synthetic result composition');assert.equal(calls,stage==='mutation'?2:3);assert.equal(mutations,1);
 });
 test(`${action}: successful mutation and confirmation remains verified`,async()=>{
  const {result,calls,mutations,after}=await scenario(action,'none');
  assert.equal(result.ok,true);assert.equal(result.data.verified,true);assert.equal(calls,3);assert.equal(mutations,1);
  assert.equal(action==='delete'?after:after?.title,action==='delete'?undefined:'Synthetic result composition');
 });
}
