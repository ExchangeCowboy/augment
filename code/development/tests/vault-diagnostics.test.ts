import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??'.');
const {runtimeTools}=await import(pathToFileURL(join(product,'mods/a2a/context.ts')).href);
const {Vault}=await import(pathToFileURL(join(product,'mods/password-vault/store.ts')).href);
async function fixture(work:(tools:any,root:string)=>Promise<void>,lite=false){const root=mkdtempSync(join(tmpdir(),'vault-diagnostics-'));try{for(const d of ['config','workspace','identity','skills'])mkdirSync(join(root,d),{recursive:true});writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n');writeFileSync(join(root,'config/mods.toml'),`[mods]\npassword-vault=${!lite}\npassword-vault-lite=${lite}\nload-skill=true\nrun-command=true\n`);const tools=runtimeTools(root,product);await tools.execute('load-skill',{name:lite?'vault-lite-use':'password-vault-use'});await work(tools,root);}finally{rmSync(root,{recursive:true,force:true});}}
for(const lite of [false,true])test(`${lite?'Lite':'Original'} invalid/capability/cancelled diagnostics are safe and effect-free`,()=>fixture(async(tools,root)=>{
 const name=lite?'vault-add':'password-vault',args=lite?{type:'local',friendlyname:'Synthetic'}:{action:'add',title:'Synthetic',target:'process://local'};
 let result=await tools.execute(name,{...args,password:'PRIVATE_SENTINEL'});assert.equal(result.data.code,'INVALID_ARGUMENTS');assert.equal(result.data.outcome,'not_applied');assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SENTINEL/);assert.equal(existsSync(join(root,'data/password-vault')),false);
 result=await tools.execute(name,args);assert.equal(result.data.code,'PRIVATE_ENTRY_UNAVAILABLE');assert.equal(existsSync(join(root,'data/password-vault')),false);
 tools.privateInteraction=async(work:any)=>work();result=await tools.execute(name,args);assert.equal(result.data.code,'PRIVATE_ENTRY_UNAVAILABLE');assert.equal(result.data.outcome,'not_applied');
 tools.privateInteraction=async()=>undefined;result=await tools.execute(name,args);assert.equal(result.data.code,'CANCELLED');const vault=new Vault(root);try{assert.deepEqual(vault.list(),[]);}finally{vault.close();}
 tools.privateInteraction=async()=>{throw Error('PRIVATE_SENTINEL arbitrary IO error');};result=await tools.execute(name,args);assert.equal(result.data.code,'VAULT_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SENTINEL/);
 const save=Vault.prototype.save;Vault.prototype.save=function(this:any,c:any,id?:string,expected?:number){save.call(this,c,id,expected);throw Error('PRIVATE_SENTINEL post-commit failure');};
 try{tools.privateInteraction=async()=>({username:'fixture',password:'synthetic-only-password'});result=await tools.execute(name,args);assert.equal(result.data.outcome,'unknown');assert.equal(result.data.code,'VAULT_UNAVAILABLE');const check=new Vault(root);try{assert.equal(check.list().length,1);}finally{check.close();}}finally{Vault.prototype.save=save;}
},lite));
test('remote management denial is emitted only by receiving policy and does not disable local adds with no managers',()=>fixture(async(tools,root)=>{
 const vault=new Vault(root);try{
  assert.throws(()=>vault.receive('peer','local',{sender:'peer',recipient:'local',action:'list'},false),(e:any)=>e.code==='REMOTE_MANAGEMENT_NOT_AUTHORIZED');
  assert.throws(()=>vault.receive('peer','local',{sender:'wrong',recipient:'local',action:'list'},false),(e:any)=>e.code!=='REMOTE_MANAGEMENT_NOT_AUTHORIZED');
 }finally{vault.close();}
 tools.privateInteraction=async()=>({username:'fixture',password:'synthetic-only-password'});const result=await tools.execute('password-vault',{action:'add',title:'Synthetic',target:'process://local'});assert.equal(result.ok,true);assert.doesNotMatch(JSON.stringify(result),/synthetic-only-password/);
}));
