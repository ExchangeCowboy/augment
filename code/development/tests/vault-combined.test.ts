import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,cpSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??new URL('../../',import.meta.url).pathname);
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Vault}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
const {parseAction}=await load('app/providers/protocol.ts');
const {actionFields}=await load('app/action-fields.ts');
function fixture(full=false){const r=mkdtempSync(join(process.env.TMPDIR!,'combined-'));for(const d of ['config','workspace','identity','skills','memory'])mkdirSync(join(r,d),{recursive:true});writeFileSync(join(r,'config/mods.toml'),`[mods]\npassword-vault-lite=${!full}\npassword-vault=${full}\nrun-command=false\na2a=false\nteach-agent=false\nload-skill=true\n`);writeFileSync(join(r,'config/augment.toml'),'[access]\nlevel=5\n[onboarding]\nfirst_run=false\n');return r;}
const wire=(args:any)=>JSON.stringify({action:{kind:'tool',tool:'vault',arguments:args}});
const noise=(spec:any,action:string,active:any)=>Object.fromEntries(Object.keys(spec.parameters.properties).filter(k=>k!=='action'&&!actionFields.vault[action].includes(k)).map(k=>[k,{ignored:['wrong',false,42]}]));
test('Lite selection advertises one combined vault, optional guide, action-first provider and dispatch preserve exact state',async()=>{
 const r=fixture(),t=runtimeTools(r,product);let v:any;try{
 const specs=t.specs();assert.deepEqual(specs.filter((s:any)=>s.name==='password-vault'||s.name==='vault'||s.name.startsWith('vault-')).map((s:any)=>s.name),['vault']);const spec=specs.find((s:any)=>s.name==='vault');assert.equal(t.loaded.size,0);
 v=new Vault(r);const e=v.save({title:'Fixture',target:'ssh://fixture.invalid:22',username:'synthetic',password:'synthetic-only'});let forms=0;t.privateInteraction=async()=>{forms++;return {username:'private-fixture',password:'synthetic-form-only'};};
 for(const value of [null,false,42,'wrong',[],{wrong:true}]){
  const args={action:'find',query:'Fixture',...Object.fromEntries(Object.keys(spec.parameters.properties).filter(k=>!['action','query','friendlyname','target','username'].includes(k)).map(k=>[k,value]))};const a=parseAction(wire(args),specs);assert.equal(a.kind,'tool');assert.deepEqual(a.arguments,{action:'find',query:'Fixture'});const result=await t.execute(a.tool,a.arguments);assert.equal(result.ok,true);assert.equal(result.data.total,1);assert.equal(v.list().length,1);
 }
 for(const args of [{action:'find',unknown:true},{action:'find',password:'do-not-echo-fixture'},{action:'not-an-action'},{action:'delete'},{action:'delete',reference:{id:e.id,revision:'wrong'}}]){assert.throws(()=>parseAction(wire(args),specs));const result=await t.execute('vault',args);assert.equal(result.ok,false);assert.equal(JSON.stringify(result).includes('do-not-echo-fixture'),false);assert.equal(v.list().length,1);}
 assert.equal(forms,0);assert.equal((await t.execute('vault',{action:'delete',reference:{id:e.id,revision:2}})).data.code,'REVISION_CONFLICT');assert.ok(v.get(e.id));
 const del={action:'delete',reference:{id:e.id,revision:1}};const a=parseAction(wire({...noise(spec,'delete',del),...del}),specs);const result=await t.execute(a.tool,a.arguments);assert.equal(result.data.verified,true);assert.equal(v.get(e.id),undefined);assert.equal(v.revision(e.id),2);
 assert.equal((await t.execute('vault',{action:'add',type:'local',friendlyname:'Local',command:[]})).ok,true);assert.equal(forms,1);assert.equal(v.list()[0].target,'process://local');assert.equal(t.loaded.size,0);
 }finally{v?.close();rmSync(r,{recursive:true,force:true});}
});
test('scope and per-operation disables survive consolidation; no form or transport on invalid active arguments',async()=>{
 const r=fixture();try{
 writeFileSync(join(r,'config/vault-delete.toml'),'enabled=false\n');const t=runtimeTools(r,product),v=new Vault(r);const e=v.save({title:'Fixture',target:'ssh://fixture.invalid:22',username:'synthetic',password:'synthetic-only'});let forms=0;t.privateInteraction=async()=>{forms++;throw Error('no form expected');};
 for(const args of [{action:'add',type:'ssh',friendlyname:'X',host:'ssh://invalid',port:22},{action:'add',type:'local',friendlyname:'X',port:22},{action:'http-login',id:e.id},{action:'teach',id:e.id,peer:'unapproved'},{action:'delete',reference:{id:e.id,revision:1}}]){const result=await t.execute('vault',args);assert.equal(result.ok,false);assert.ok(v.get(e.id));}assert.equal(forms,0);
 const ssh=await t.execute('vault',{action:'ssh-exec',reference:{id:e.id,revision:1},command:'hostname',friendlyname:[]});assert.equal(ssh.ok,false);assert.match(JSON.stringify(ssh),/capability|run.command|disabled/i);assert.ok(v.get(e.id));v.close();
 writeFileSync(join(r,'config/vault.toml'),'enabled=false\n');const off=runtimeTools(r,product);assert.equal(off.specs().some((s:any)=>s.name==='vault'),false);assert.equal((await off.execute('vault',{action:'find'})).ok,false);
 }finally{rmSync(r,{recursive:true,force:true});}
});
test('Full selection retains existing full actions and shared store without enabling remote capabilities',async()=>{
 const r=fixture(true);let v:any;try{
 const t=runtimeTools(r,product),spec=t.specs().find((s:any)=>s.name==='vault');assert.ok(spec);for(const action of ['list','get','query','add','update','delete','ssh-exec','ssh-trust','ssh-reset','http-basic','http-form','http-login','http-request','http-logout','teach','remote-list','remote-get','remote-delete','find'])assert.ok(spec.parameters.properties.action.enum.includes(action));
 v=new Vault(r);const e=v.save({title:'Full fixture',target:'https://fixture.invalid',username:'synthetic',password:'synthetic-only'});
 for(const active of [{action:'list'},{action:'get',id:e.id},{action:'query',query:'Full'},{action:'find',friendlyname:'Full fixture'}]){const a=parseAction(wire({...noise(spec,active.action,active),...active}),[spec]);assert.equal((await t.execute(a.tool,a.arguments)).ok,true);}
 assert.equal((await t.execute('vault',{action:'update',id:e.id,revision:1})).ok,false);assert.equal((await t.execute('vault',{action:'remote-list',peer:'unapproved'})).ok,false);assert.ok(v.get(e.id));
 }finally{v?.close();rmSync(r,{recursive:true,force:true});}
});

test('combined capability retains exact private stdin reference/destination/channel binding',async()=>{
 const r=fixture(),t=runtimeTools(r,product),v=new Vault(r);try{
 const {withPrivateInput}=await load('mods/password-vault/process-input.ts');const e=v.save({title:'Local',target:'process://local',username:'synthetic',password:'synthetic-private-input'});const descriptor={reference:{id:e.id,revision:1},target:'process://local',channel:'stdin'};let calls=0;
 const use=async(input:any,target='process://local',username='synthetic')=>withPrivateInput(t,input,target,username,async(steps:any[],valid:any)=>{calls++;assert.equal(steps[0].value,'synthetic-private-input');assert.equal(valid(),true);return {lines:steps.length};},v);
 assert.deepEqual(await use([descriptor]),{lines:1});assert.equal(calls,1);
 for(const d of [{...descriptor,channel:'pty'},{...descriptor,reference:{id:e.id,revision:2}},{...descriptor,target:'ssh://fixture.invalid'}])await assert.rejects(use([d]));await assert.rejects(use([descriptor],'process://local','other'));assert.equal(calls,1);assert.equal(v.list().length,1);
 }finally{v.close();rmSync(r,{recursive:true,force:true});}
});

test('supported repeated preservation retires stock splits, preserves custom inert guides/neighbors and encrypted entries',async()=>{
 const r=fixture();let current=r;try{
 const old=process.env.AUGMENT_OLD_VAULT_PRODUCT!;assert.ok(old);for(const name of ['password-vault','password-vault-lite'])cpSync(join(old,'mods',name),join(r,'mods',name),{recursive:true});
 const custom='# Preserved owner vault notes\n';writeFileSync(join(r,'mods/password-vault-lite/skills/vault-lite-use/SKILL.md'),custom);writeFileSync(join(r,'mods/password-vault-lite/tools/vault-find/custom.txt'),'custom neighbor');const v=new Vault(r),entry=v.save({title:'Retained',target:'process://local',username:'synthetic',password:'synthetic-retained'});v.close();
 const {preserveInstallation}=await load('app/installation-state.ts');const {ModRegistry}=await load('app/mods.ts');
 for(let i=0;i<2;i++){
  const stage=join(r,'stage-'+i);mkdirSync(stage);for(const d of ['config','identity','skills','tools','mods'])cpSync(join(product,d),join(stage,d),{recursive:true});await preserveInstallation(current,stage);
  for(const name of ['vault-add','vault-find','vault-delete','vault-ssh-exec','vault-ssh-reset'])assert.equal(existsSync(join(stage,'mods/password-vault-lite/tools',name,'tool.json')),false);
  assert.ok(existsSync(join(stage,'mods/password-vault-lite/tools/vault/tool.json')));assert.equal(readFileSync(join(stage,'mods/password-vault-lite/tools/vault-find/custom.txt'),'utf8'),'custom neighbor');assert.equal(readFileSync(join(stage,'mods/password-vault-lite/skills/vault-lite-use/SKILL.pre-mod.md'),'utf8'),custom);
  const registry=new ModRegistry(join(stage,'mods'),join(stage,'config'));assert.deepEqual(registry.statuses().filter((m:any)=>m.error),[]);assert.equal(registry.statuses().find((m:any)=>m.id==='password-vault-lite').running,true);const after=new Vault(stage);assert.equal(after.get(entry.id).revision,1);assert.equal(after.list().length,1);after.close();current=stage;
 }
 }finally{rmSync(r,{recursive:true,force:true});}
});
