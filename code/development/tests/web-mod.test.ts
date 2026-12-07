import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, cp, readFile, writeFile, rm, symlink, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { preserveInstallation } from '../../app/installation-state.ts';
import { ModRegistry } from '../../app/mods.ts';
import { Tools } from '../../app/tools.ts';
import { Skills } from '../../app/skills.ts';
import { parseConfig } from '../../app/config.ts';
const product=resolve(import.meta.dirname,'../..');
const names=['web_read','web_search'];
const obsolete=names.flatMap(name=>['tool.json',name+'.ts',name.replace('_','-')+'.ts'].map(file=>'tools/'+name+'/'+file));
const retiredSupport=['app/dependencies/html.ts','app/dependencies/cheerio.ts'];
const html='<div class="result"><a class="result__a" href="https://example.com/evidence">Fixture evidence</a><span class="result__snippet">Offline snippet</span></div>';
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'augment-web-mod-'));
 for(const dir of ['mods','tools','skills','config','identity','memory','workspace','app'])await mkdir(join(root,dir),{recursive:true});
 await cp(join(product,'mods/web'),join(root,'mods/web'),{recursive:true});
 for(const file of await readdir(join(product,'app')))if(file.endsWith('.ts'))await cp(join(product,'app',file),join(root,'app',file));
 await cp(join(product,'mods/load-skill'),join(root,'mods/load-skill'),{recursive:true});
 await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill = true\n');
 // Exercise installed dependency resolution, not source-tree ancestor resolution.
 await symlink(join(product,'node_modules'),join(root,'app/node_modules'),'dir');
 await writeFile(join(root,'app/package.json'),'{"type":"module"}');
 await cp(join(product,'app/dependencies'),join(root,'app/dependencies'),{recursive:true});
 await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\n');
 return root;
}
function tools(root:string,settings={}){
 const mods=new ModRegistry(join(root,'mods'),join(root,'config'));
 const skills=new Skills(join(root,'skills'),join(root,'skills/.revisions'));
 let calls=0;
 const t=new Tools({skills,cwd:join(root,'workspace'),toolRoot:join(root,'tools'),mods,settings,
 searchFetch:async(url)=>{calls++;assert.equal(new URL(String(url)).origin,'https://html.duckduckgo.com');return new Response(html,{headers:{'content-type':'text/html'}});},
 webReadFetch:async(url,init)=>{calls++;assert.equal(String(url),'https://example.com/evidence');assert.equal(init?.redirect,'manual');return new Response('Offline page content',{headers:{'content-type':'text/plain'}});}});
 return {t,mods,skills,calls:()=>calls};
}
async function dispatch(t:Tools){
 assert.equal((await t.execute('load-skill',{name:'web-research'})).ok,true);
 const search=await t.execute('web_search',{query:'offline fixture'});assert.equal(search.ok,true,search.error);assert.equal((search.data as any).results[0].title,'Fixture evidence');
 const read=await t.execute('web_read',{url:'https://example.com/evidence'});assert.equal(read.ok,true,read.error);assert.equal((read.data as any).text,'Offline page content');
}
test('Web defaults off; explicit installed registry dispatch and skill obey restart-only switches',async()=>{
 const root=await fixture();try{
  let f=tools(root);assert.equal(f.mods.statuses().find(s=>s.id==='web')!.running,false);await f.mods.setEnabled('web',true);f=tools(root);const status=f.mods.statuses().find(s=>s.id==='web')!;assert.equal(status.friendlyName,'Web');assert.equal(status.augmentVersion,'1.0');assert.equal(status.running,true);
  await dispatch(f.t);assert.equal((await f.skills.catalog()).filter(s=>s.name==='web-research').length,1);
  assert.equal((await f.t.execute('load-skill',{name:'web-research'})).ok,true);
  assert.match((await f.skills.load('web-research')).content,/next_offset/);
  const before=f.calls();for(const url of ['file:///secret','https://owner:secret@example.com/','ftp://example.com/'])assert.equal((await f.t.execute('web_read',{url})).ok,false);
  assert.equal(f.calls(),before,'invalid URLs rejected before fixture transport');
  await f.mods.setEnabled('web',false);assert.equal(f.mods.statuses().find(s=>s.id==='web')!.pendingRestart,true);await dispatch(f.t);
  f=tools(root);for(const name of names){assert.equal(f.t.registry.has(name),false);assert.equal((await f.t.execute(name,{})).ok,false);}
  assert.equal((await f.skills.catalog()).some(s=>s.name==='web-research'),false);await assert.rejects(f.skills.load('web-research'),/not found/);
  await f.mods.setEnabled('web',true);assert.equal(f.mods.statuses().find(s=>s.id==='web')!.pendingRestart,true);assert.equal(f.t.registry.has('web_read'),false);
  f=tools(root);await dispatch(f.t);assert.equal((await f.skills.catalog()).length,1);
 }finally{await rm(root,{recursive:true,force:true});}
});
for(const mode of ['legacy','tool-local','mod','combined'])test('Web preserves explicit saved disable: '+mode,async()=>{
 const root=await fixture();try{
  let settings={};if(mode==='legacy'||mode==='combined')settings=parseConfig({tools:{web_read:false,web_search:false}}).tools;
  if(mode==='tool-local'||mode==='combined')for(const name of names)await writeFile(join(root,'config',name+'.toml'),'# owner choice\nenabled = false\n');
  if(mode==='mod'||mode==='combined')await writeFile(join(root,'config/mods.toml'),'[mods]\nweb = false\n');
  const f=tools(root,settings);for(const name of names){assert.equal(f.t.specs().some(s=>s.name===name),false);assert.equal((await f.t.execute(name,{})).ok,false);}
  assert.equal(f.calls(),0);
 }finally{await rm(root,{recursive:true,force:true});}
});
async function legacy(root:string,edited:boolean){
 for(const name of names)await cp(join(product,'mods/web/tools',name),join(root,'tools',name),{recursive:true});
 await mkdir(join(root,'skills/web-research'),{recursive:true});
 const guide=await readFile(join(product,'mods/web/skills/web-research/SKILL.md'),'utf8');
 await writeFile(join(root,'skills/web-research/SKILL.md'),guide+(edited?'\nOwner guidance preserved.\n':''));
 const kept={'identity/soul.md':'Owner soul\n','config/mods.toml':'# owner\n[mods]\nload-skill = true\nweb = true\n','config/web_read.toml':'enabled = true\nmax_characters = 321\n','tools/web_read/notes.txt':'owner tool notes\n','skills/web-research/notes.txt':'owner skill notes\n','workspace/owner.txt':'owner data\n'};
 for(const [path,bytes]of Object.entries(kept))await writeFile(join(root,path),bytes);
 return {kept,guide:guide+(edited?'\nOwner guidance preserved.\n':'')};
}
async function verify(root:string,kept:Record<string,string>,editedGuide?:string){
 const f=tools(root);for(const name of names)assert.equal(f.t.registry.names().filter(n=>n===name).length,1);await dispatch(f.t);
 assert.equal(f.t.webReadSettings?.max_characters,321);
 assert.equal((await f.skills.catalog()).filter(s=>s.name==='web-research').length,1);
 for(const name of obsolete)assert.equal(existsSync(join(root,name)),false,name);
 assert.equal(existsSync(join(root,'skills/web-research/SKILL.md')),false);
 if(editedGuide)assert.equal(await readFile(join(root,'skills/web-research/SKILL.pre-web-mod.md'),'utf8'),editedGuide);
 for(const [path,bytes]of Object.entries(kept))assert.equal(await readFile(join(root,path),'utf8'),bytes,path);
 await f.mods.setEnabled('web',false);assert.equal((await tools(root).skills.catalog()).length,0);await f.mods.setEnabled('web',true);
}
for(const edited of [false,true])test('local old-layout preservation is narrow and repeatable; edited guide: '+edited,async()=>{
 const installed=await fixture(),stage=await fixture();try{
  const {kept,guide}=await legacy(installed,edited);
  await preserveInstallation(installed,stage);await verify(stage,kept,edited?guide:undefined);
  await preserveInstallation(installed,stage);await verify(stage,kept,edited?guide:undefined);
  for(const path of obsolete)assert.equal(existsSync(join(installed,path)),true);
 }finally{await rm(installed,{recursive:true,force:true});await rm(stage,{recursive:true,force:true});}
});
test('no replacement Web package leaves old layout intact',async()=>{
 const installed=await fixture(),stage=await fixture();try{
  await legacy(installed,true);await rm(join(installed,'mods/web'),{recursive:true});await rm(join(stage,'mods/web'),{recursive:true});
  await preserveInstallation(installed,stage);for(const path of obsolete)assert.equal(existsSync(join(stage,path)),true);
  assert.equal(existsSync(join(stage,'skills/web-research/SKILL.md')),true);
 }finally{await rm(installed,{recursive:true,force:true});await rm(stage,{recursive:true,force:true});}
});
for(const inventory of [false,true])test('native staged updater retires legacy Web with inventory: '+inventory,async()=>{
 const installed=await fixture(),incoming=await fixture();try{
  const {kept,guide}=await legacy(installed,true);
  await mkdir(join(installed,'app/dependencies'),{recursive:true});
  for(const path of retiredSupport)await writeFile(join(installed,path),'// legacy Web dependency adapter\n');
  // Incoming release dependencies are not part of this narrow overlay fixture.
  await rm(join(incoming,'app/node_modules'));await rm(join(installed,'app/node_modules'));
  const result=spawnSync('python3',['-B','-c',`
import hashlib, importlib.util, json, pathlib, sys
spec=importlib.util.spec_from_file_location('updater',sys.argv[1]);u=importlib.util.module_from_spec(spec);spec.loader.exec_module(u)
root,incoming=map(pathlib.Path,sys.argv[2:4]);(root.parent/'.cache/augment-bootstrap').mkdir(parents=True,exist_ok=True)
if sys.argv[4]=='true':
 (root/u.SHIPPED).write_text(json.dumps([{'path':p} for p in json.loads(sys.argv[5])]))
entries=[{'path':str(p.relative_to(incoming)),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in incoming.rglob('*') if p.is_file()]
(incoming/u.SHIPPED).write_text(json.dumps(entries))
u.ownership=lambda path:{'launcher':str(root/'fixture-launcher'),'services':[]};u.quiescent=lambda *args:None
# Fixture-only seam: no installers, services, model calls or host process inspection.
real_run=u.subprocess.run
def prepared(argv,**kwargs):
 if pathlib.Path(argv[0]).name=='node':
  assert argv[1:3]==['--input-type=module','-e'] and 'migrateCustomSkills' in argv[3]
  return real_run(argv,**kwargs)
 assert argv[0] in ('bash',str(root/'fixture-launcher')),argv
 if argv[0]=='bash':
  (pathlib.Path(argv[1]).parent/'node_modules').symlink_to(sys.argv[6],target_is_directory=True)
u.subprocess.run=prepared
# Migration-only fixture: lifecycle behavior is exercised by test_update_processes.py.
u.Lifecycle=lambda *args:__import__('types').SimpleNamespace(stop=lambda:None,restore=lambda:None,overrides=[])
u.transaction_path=lambda root:root.parent/(root.name+'-fixture-transaction.json')
u.update(root,incoming)
`,join(product,'app/update.py'),installed,incoming,String(inventory),JSON.stringify([...obsolete,...retiredSupport]),join(product,'node_modules')],{encoding:'utf8'});
  assert.equal(result.status,0,result.stdout+result.stderr);await verify(installed,kept,guide);
  for(const path of retiredSupport)assert.equal(existsSync(join(installed,path)),false,path);
 }finally{await rm(installed,{recursive:true,force:true});await rm(incoming,{recursive:true,force:true});}
});
