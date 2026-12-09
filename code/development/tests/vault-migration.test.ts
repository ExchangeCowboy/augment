import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,cpSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {parse} from 'smol-toml';
import {ModRegistry} from '../../app/mods.ts';
import {initializeData} from '../../app/paths.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
const product=resolve(import.meta.dirname,'../..');
const expected=['clock','cortex','diagnostics','dream','edit-file','load-skill','remember','run-command','skill-management','update-soul','update-user','vault','web'].sort();
function fixture(){const root=mkdtempSync(join(tmpdir(),'canonical-vault-'));mkdirSync(join(root,'config'));return root;}
function registry(root:string){return new ModRegistry(join(product,'mods'),join(root,'config'));}
test('stock-seeded and absent mod settings have exactly the selected defaults; initialization repeats without resets',async()=>{
 for(const stock of [true,false]){const root=fixture();try{
  if(stock)await initializeData(product,root);
  let mods=registry(root);assert.deepEqual(mods.statuses().filter(m=>m.running).map(m=>m.id).sort(),expected);
  assert.deepEqual(mods.statuses().filter(m=>m.error),[]);
  assert.deepEqual(mods.statuses().filter(m=>/vault/i.test(m.friendlyName)).map(m=>[m.id,m.friendlyName]),[['vault','Vault']]);
  await mods.setChoices({'vault':false,'clock':false,'a2a':true});const before=readFileSync(join(root,'config/mods.toml'),'utf8');
  if(stock)await initializeData(product,root);
  mods=registry(root);assert.equal(readFileSync(join(root,'config/mods.toml'),'utf8'),before);assert.equal(mods.available('vault'),false);assert.equal(mods.available('a2a'),true);
 }finally{rmSync(root,{recursive:true,force:true});}}
});
test('old effective enablement migrates deterministically; explicit new choice wins; read-only does not write',()=>{
 const values=[undefined,false,true];
 for(const regular of values)for(const lite of values)for(const canonical of values){
  const root=fixture();try{
   const choices:any={clock:false};if(regular!==undefined)choices['password-vault']=regular;if(lite!==undefined)choices['password-vault-lite']=lite;if(canonical!==undefined)choices.vault=canonical;
   const content='[mods]\n'+Object.entries(choices).map(([k,v])=>`${k}=${v}`).join('\n')+'\n';writeFileSync(join(root,'config/mods.toml'),content);
   const wanted=canonical??(regular===undefined&&lite===undefined?true:regular===true!== (lite===true));
   const ro=new ModRegistry(join(product,'mods'),join(root,'config'),{readOnly:true});assert.equal(ro.available('vault'),wanted);assert.equal(readFileSync(join(root,'config/mods.toml'),'utf8'),content);
   for(let i=0;i<2;i++){const m=registry(root);assert.equal(m.available('vault'),wanted);const saved=parse(readFileSync(join(root,'config/mods.toml'),'utf8')).mods as any;assert.equal(saved.vault,wanted);assert.equal(saved.clock,false);}
  }finally{rmSync(root,{recursive:true,force:true});}
 }
});
test('canonical capability is five actions only; encrypted legacy types, revisions and SSH pins survive',async()=>{
 const root=fixture();try{
  await initializeData(product,root);writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n[onboarding]\nfirst_run=false\n');
  const {Vault}=await import('../../mods/vault/store.ts');const v=new Vault(root);
  const records=['process://local','ssh://synthetic.invalid:22','https://synthetic.invalid'].map((target,i)=>v.save({title:'Synthetic '+i,target,username:'synthetic',password:'synthetic-not-a-real-secret'}));
  const pin='SHA256:'+'a'.repeat(43);v.trustSSH(JSON.stringify(['synthetic.invalid',22]),pin);v.close();
  const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});
  const advertised=tools.specs().filter(s=>/vault/.test(s.name));assert.deepEqual(advertised.map(s=>s.name),['vault']);assert.deepEqual((advertised[0].parameters as any).properties.action.enum.slice().sort(),['add','delete','find','ssh-exec','ssh-reset']);
  for(const name of ['password-vault','vault-add','vault-find','vault-delete'])assert.equal((await tools.execute(name,{})).ok,false);
  for(const action of ['list','get','query','update','http-login','remote-list'])assert.equal((await tools.execute('vault',{action})).ok,false);
  const found=await tools.execute('vault',{action:'find'});assert.equal(found.ok,true);assert.equal((found.data as any).total,3);
  const after=new Vault(root);assert.equal(after.list().length,records.length);for(const r of records){assert.equal(after.get(r.id)?.revision,1);assert.equal(after.use(r.id,c=>c.password),'synthetic-not-a-real-secret');}assert.equal(after.sshPin(JSON.stringify(['synthetic.invalid',22])),pin);after.close();
 }finally{rmSync(root,{recursive:true,force:true});}
});
