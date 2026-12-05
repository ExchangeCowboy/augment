import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??new URL('../../',import.meta.url).pathname);
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Vault}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
const {ModRegistry}=await load('app/mods.ts');
const {Agent}=await load('app/agent.ts');
const {parseAction,correctedAction}=await load('app/providers/protocol.ts');
function fixture(){const root=mkdtempSync(join(process.env.TMPDIR!,'vault-lite-'));for(const d of ['config','workspace','identity','skills','memory'])mkdirSync(join(root,d),{recursive:true});writeFileSync(join(root,'config/mods.toml'),'[mods]\npassword-vault-lite=true\npassword-vault=false\nrun-command=true\nload-skill=true\n');writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n[onboarding]\nfirst_run=false\n');return root;}
test('validated fields, no private form on invalid add, exact refs, no wrong deletion, shared switching and startup conflict',async()=>{
 const root=fixture(),tools=runtimeTools(root,product);await tools.execute('load-skill',{name:'vault-lite-use'});let forms=0;tools.privateInteraction=async()=>{forms++;throw Error('should not open');};
 for(const args of [{},{type:'ssh',friendlyname:'Fixture',host:'ssh://host',port:22},{type:'ssh',friendlyname:'Fixture',host:'host',port:'22'},{type:'ssh',friendlyname:'Fixture',host:'host',port:22,id:'invented'}]){const r=await tools.execute('vault-add',args);assert.equal(r.ok,false);assert.match(r.error,/Correct syntax:/);assert.equal(r.data.outcome,'not_applied');}assert.equal(forms,0);
 const rejectedSecret=crypto.randomUUID();const rejection=await tools.execute('vault-add',{type:'ssh',friendlyname:'Fixture',host:'host',port:22,password:rejectedSecret});assert.equal(rejection.ok,false);assert.equal(JSON.stringify(rejection).includes(rejectedSecret),false);assert.match(rejection.error,/arguments.password: unsupported/);assert.equal(forms,0);
 const unicode=await tools.execute('vault-add',{type:'ssh',friendlyname:'😀'.repeat(200),host:'host',port:22});assert.equal(unicode.data.code,'INVALID_ARGUMENTS');assert.equal(forms,0);
 const v=new Vault(root),e=v.save({title:'Fixture',target:'ssh://fixture.invalid:22',username:'synthetic-user',password:crypto.randomUUID()}),other=v.save({title:'Other',target:'ssh://other.invalid',username:'other',password:crypto.randomUUID()});
 const found=await tools.execute('vault-find',{friendlyname:'Fixture'});assert.equal(found.data.total,1);const reference=found.data.entries[0].reference;assert.deepEqual(reference,{id:e.id,revision:1});
 assert.equal((await tools.execute('vault-delete',{reference:{id:e.id,revision:2}})).data.code,'REVISION_CONFLICT');assert.ok(v.get(other.id));assert.ok(v.get(e.id));
 assert.equal((await tools.execute('vault-delete',{reference:{id:'invented',revision:1}})).data.code,'NOT_FOUND');
 const r=await tools.execute('vault-delete',{reference});assert.equal(r.data.verified,true);assert.equal(v.get(e.id),undefined);assert.equal(v.revision(e.id),2);assert.ok(v.get(other.id));
 const config=join(root,'config/mods.toml'),before=readFileSync(config,'utf8');await assert.rejects(tools.mods.setEnabled('password-vault',true),/alternative interfaces/);assert.equal(readFileSync(config,'utf8'),before);
 await tools.mods.setChoices({'password-vault-lite':false,'password-vault':true});const original=runtimeTools(root,product);assert.ok(original.enabled('password-vault'));await original.execute('load-skill',{name:'password-vault-use'});assert.equal(original.enabled('vault-find'),false);assert.equal((await original.execute('password-vault',{action:'get',id:other.id})).data.entry.id,other.id);
 writeFileSync(config,'[mods]\npassword-vault=true\npassword-vault-lite=true\nrun-command=true\n');const conflict=new ModRegistry(join(product,'mods'),join(root,'config'));assert.equal(conflict.statuses().filter((s:any)=>['password-vault','password-vault-lite'].includes(s.id)&&s.running).length,0);assert.ok(conflict.statuses().find((s:any)=>s.id==='run-command').running);await conflict.setEnabled('password-vault',false);v.close();
});
test('actual Agent receives provider schema correction, then permits 35 failed deletion calls and exact success',async()=>{
 const root=fixture(),tools=runtimeTools(root,product),v=new Vault(root),entry=v.save({title:'Fixture',target:'ssh://fixture.invalid',username:'synthetic',password:crypto.randomUUID()});let calls=0,corrections=0;const progression:any[]=[];
 const provider={next:async(input:any)=>correctedAction(input,async(current:any)=>{
  if(calls++===0){corrections++;return parseAction(JSON.stringify({action:{kind:'tool',tool:'vault-delete',arguments:{reference:{id:entry.id}}}}),current.tools);}
  if(calls===2){assert.match(current.instructions,/arguments.reference.revision: required/);assert.match(current.instructions,/Correct syntax/);}
  if(!tools.loaded.has('vault-lite-use'))return {kind:'tool',tool:'load-skill',arguments:{name:'vault-lite-use'}};
  const results=current.history.filter((e:any)=>e.role==='tool').map((e:any)=>JSON.parse(e.content)).filter((r:any)=>r.name==='vault-delete');progression.push(...results.slice(-1));
  if(results.length<35)return {kind:'tool',tool:'vault-delete',arguments:{reference:{id:'not-an-id',revision:1}}};
  if(results.length===35)return {kind:'tool',tool:'vault-delete',arguments:{reference:{id:entry.id,revision:1}}};
  assert.equal(results.at(-1).data.verified,true);return {kind:'reply',message:'Exact deletion verified.'};
 })};
 const agent=new Agent({provider,tools,personality:'Synthetic offline plumbing test.',maxSteps:50,compactAt:450000});assert.equal(await agent.run('Delete the selected synthetic login after corrections.'),'Exact deletion verified.');assert.equal(corrections,1);assert.equal(agent.history.filter((e:any)=>e.role==='tool'&&JSON.parse(e.content).name==='vault-delete').length,36);assert.equal(v.get(entry.id),undefined);v.close();
 console.log('OFFLINE_AGENT_EVIDENCE',JSON.stringify({schemaCorrections:corrections,failedDeletes:35,verifiedDeletes:1,providerCalls:calls}));
});
test('Lite local-process private entry uses explicit local target and rejects ambiguous destinations',async()=>{
 const root=fixture(),tools=runtimeTools(root,product);await tools.execute('load-skill',{name:'vault-lite-use'});let forms=0;
 tools.privateInteraction=async()=>{forms++;return {username:'synthetic-user',password:crypto.randomUUID()};};
 for(const args of [{type:'local',friendlyname:'Local',host:'host'},{type:'local',friendlyname:'Local',port:22},{type:'ssh',friendlyname:'SSH'}]){const r=await tools.execute('vault-add',args);assert.equal(r.ok,false);assert.equal(r.data.outcome,'not_applied');}assert.equal(forms,0);
 const r=await tools.execute('vault-add',{type:'local',friendlyname:'Local'});assert.equal(r.ok,true);assert.equal(r.data.entry.target,'process://local');assert.equal(forms,1);assert.equal(Object.hasOwn(r.data.entry,'password'),false);
});
