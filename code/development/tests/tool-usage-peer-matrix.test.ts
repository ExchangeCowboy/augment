import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp,symlink,appendFile,readdir,lstat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Action,Entry,ProviderInput} from '../../app/types.ts';
const source=resolve(import.meta.dirname,'../..');
async function fixture(){
 const base=await mkdtemp(join(tmpdir(),'usage-peer-matrix-')),product=join(base,'product'),root=join(base,'data');
 await mkdir(join(root,'config'),{recursive:true});await mkdir(product);
 await cp(join(source,'app'),join(product,'app'),{recursive:true,filter:p=>!p.includes('node_modules')&&!p.includes('/logs')&&!p.includes('/temp')});
 for(const mod of ['a2a','load-skill'])await cp(join(source,'mods',mod),join(product,'mods',mod),{recursive:true});
 await symlink(join(source,'node_modules'),join(product,'node_modules'),'dir');await writeFile(join(product,'package.json'),'{"type":"module"}');
 await writeFile(join(root,'config/mods.toml'),'[mods]\na2a=true\nload-skill=true\n');await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\n');
 const {runPeerTask}:typeof import('../../mods/a2a/tools/a2a/runner.ts')=await import(pathToFileURL(join(product,'mods/a2a/tools/a2a/runner.ts')).href);
 return {base,root,runPeerTask,guide:join(product,'mods/a2a/skills/a2a-task-use/SKILL.md'),file:join(root,'workspace/a2a/matrix/result.txt')};
}
const load:Action={kind:'tool',tool:'load-skill',arguments:{name:'a2a-task-use'}};
const write:Action={kind:'tool',tool:'task_write',arguments:{name:'result.txt',text:'verified'}};
const reply:Action={kind:'reply',message:'done'};
for(const mode of ['disabled','mod-disabled','missing','broken'] as const)test('restricted A2A '+mode+' reader/guide fails closed with actionable error before effects',async()=>{
 const f=await fixture();try{
  if(mode==='mod-disabled')await writeFile(join(f.root,'config/mods.toml'),'[mods]\na2a=true\nload-skill=false\n');
  if(mode==='disabled')await writeFile(join(f.root,'config/load-skill.toml'),'enabled=false\n');
  if(mode==='missing')await rm(f.guide);if(mode==='broken')await writeFile(f.guide,'not a skill');
  const actions=[write,load,reply],errors:string[]=[];
  await f.runPeerTask(f.root,'matrix','Synthetic negative matrix',()=>({next:async input=>{
   if(actions.length<3){const last=JSON.parse(input.history.at(-1)!.content);assert.equal(last.ok,false);errors.push(last.error);assert.equal(existsSync(f.file),false);}
   return actions.shift()!;
  }}),()=>false);
  assert.equal(errors.length,2);for(const error of errors)assert.match(error,(mode==='disabled'||mode==='mod-disabled')?/load-skill.*disabled/:/guide.*(missing|invalid)|restore.*guide/);
 }finally{await rm(f.base,{recursive:true,force:true});}
});
test('restricted A2A changed guide requires reload; restored real receipt cannot unlock task files or owner skills',async()=>{
 const f=await fixture();try{
  const retained:Entry[]=[];let step=0;
  await f.runPeerTask(f.root,'matrix','Synthetic initial load',()=>({next:async()=>step++===0?load:reply}),()=>false,undefined,e=>retained.push(e));
  assert.ok(retained.some(e=>e.role==='tool'&&e.content.includes('a2a-task-use')));
  step=0;const seen:ProviderInput[]=[];
  const result=await f.runPeerTask(f.root,'matrix','Synthetic restored task',()=>({next:async input=>{
   seen.push(input);switch(step++){
    case 0:return write;
    case 1:assert.equal(existsSync(f.file),false);assert.match(input.history.at(-1)!.content,/load-skill/);return {kind:'tool',tool:'load-skill',arguments:{name:'owner-private-skill'}};
    case 2:assert.match(input.history.at(-1)!.content,/no owner skill access/);return load;
    case 3:assert.equal(JSON.parse(input.history.at(-1)!.content).ok,true);await appendFile(f.guide,'\nChanged test guide.\n');return write;
    case 4:assert.equal(existsSync(f.file),false);assert.match(input.history.at(-1)!.content,/reload after guide changes/);return load;
    case 5:return write;
    default:assert.equal(await readFile(f.file,'utf8'),'verified');return reply;
   }
  }}),()=>false,retained);
  assert.equal(result.state,'TASK_STATE_COMPLETED');assert.ok(seen.length>=7);
 }finally{await rm(f.base,{recursive:true,force:true});}
});

async function snapshot(root:string):Promise<unknown>{
 const rows:unknown[]=[];async function visit(dir:string,relative=''){for(const e of (await readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const rel=relative?relative+'/'+e.name:e.name,path=join(dir,e.name);const stat=await lstat(path);rows.push([rel,stat.mode,e.isDirectory()?'directory':e.isSymbolicLink()?'symlink':await readFile(path,'base64')]);if(e.isDirectory())await visit(path,rel);}}
 await visit(root);return rows;
}
for(const choices of ['missing','incomplete'] as const)for(const disposition of ['invalid','canceled','blocked'] as const)test(`restricted capability lookup is read-only: ${choices} choices / ${disposition} task`,async()=>{
 const f=await fixture();try{
  const choicesFile=join(f.root,'config/mods.toml');if(choices==='missing')await rm(choicesFile);else await writeFile(choicesFile,'# retained owner choices\n[mods]\na2a=true\n');
  await writeFile(join(f.root,'config/load-skill.toml'),'enabled=false\n');
  if(disposition==='blocked')await mkdir(join(f.root,'workspace/a2a/matrix'),{recursive:true});
  const before=await snapshot(f.root),product=resolve(f.guide,'../../../../..'),productBefore=await snapshot(product);let calls=0;
  const actions:Action[]=[write,reply];const invoke=()=>f.runPeerTask(f.root,disposition==='invalid'?'../invalid':'matrix','Synthetic read-only capability test',()=>({next:async input=>{calls++;if(calls===2){assert.equal(JSON.parse(input.history.at(-1)!.content).ok,false);assert.equal(existsSync(f.file),false);}return actions.shift()!;}}),()=>disposition==='canceled');
  if(disposition==='invalid')await assert.rejects(invoke());else {const result=await invoke();assert.equal(result.state,disposition==='canceled'?'TASK_STATE_CANCELED':'TASK_STATE_COMPLETED');}
  assert.deepEqual(await snapshot(f.root),before,'restricted capability lookup must not create/change root or config state');assert.deepEqual(await snapshot(product),productBefore,'restricted capability lookup must not migrate package state');
  if(disposition!=='blocked')assert.equal(calls,0);
 }finally{await rm(f.base,{recursive:true,force:true});}
});
for(const [label,canonical,legacy,main,expected] of [
 ['legacy-only disabled',undefined,false,{},false],['legacy-only enabled',undefined,true,{},true],
 ['canonical enabled ignores legacy disabled',true,false,{},true],['canonical disabled ignores legacy enabled',false,true,{},false],
 ['canonical true main canonical false',true,false,{'load-skill':false},false],['canonical true main legacy false',true,false,{load_skill:false},false],
 ['main canonical true does not override main legacy false',true,true,{'load-skill':true,load_skill:false},false],
 ['main legacy true does not override main canonical false',true,true,{'load-skill':false,load_skill:true},false]
] as const)test('restricted reader precedence matches ordinary dispatch: '+label,async()=>{
 const f=await fixture();try{
  if(canonical!==undefined)await writeFile(join(f.root,'config/load-skill.toml'),'enabled='+canonical+'\n');
  if(legacy!==undefined)await writeFile(join(f.root,'config/load_skill.toml'),'enabled='+legacy+'\n');
  await writeFile(join(f.root,'config/augment.toml'),'[access]\nlevel=5\n[tools]\n'+Object.entries(main).map(([k,v])=>JSON.stringify(k)+'='+v).join('\n')+'\n');
  await mkdir(join(f.root,'workspace/a2a/matrix'),{recursive:true});const before=await snapshot(f.root);let step=0;
  await f.runPeerTask(f.root,'matrix','Synthetic reader precedence',()=>({next:async input=>{
   assert.equal(input.tools.some(t=>t.name==='load-skill'),expected);
   if(step++===0)return load;assert.equal(JSON.parse(input.history.at(-1)!.content).ok,expected);return reply;
  }}),()=>false);
  assert.deepEqual(await snapshot(f.root),before,'precedence reads must never copy legacy settings or seed choices');
  const ordinaryRoot=join(f.base,'ordinary');await cp(f.root,ordinaryRoot,{recursive:true});
  const {Tools}=await import('../../app/tools.ts');const {Skills}=await import('../../app/skills.ts');const {ModRegistry}=await import('../../app/mods.ts');const product=resolve(import.meta.dirname,'../..');
  const ordinary=new Tools({skills:new Skills(join(ordinaryRoot,'skills'),'unused'),cwd:ordinaryRoot,settings:main,mods:new ModRegistry(join(product,'mods'),join(ordinaryRoot,'config'))});
  assert.equal(ordinary.enabled('load-skill'),expected,'same configuration must match ordinary ToolRegistry/Tools precedence');
 }finally{await rm(f.base,{recursive:true,force:true});}
});

for(const choice of ['missing','incomplete'] as const)test('read-only discovery retains legacy enablement fallback without persisting '+choice+' choices',async()=>{
 const f=await fixture();try{
  if(choice==='missing')await rm(join(f.root,'config/mods.toml'));else await writeFile(join(f.root,'config/mods.toml'),'# owner partial choices\n[mods]\na2a=true\n');
  await writeFile(join(f.root,'config/load_skill.toml'),'enabled=true\n');await mkdir(join(f.root,'workspace/a2a/matrix'),{recursive:true});
  const before=await snapshot(f.root);let step=0;
  await f.runPeerTask(f.root,'matrix','Synthetic read-only legacy enablement',()=>({next:async input=>{assert.ok(input.tools.some(t=>t.name==='load-skill'));if(step++===0)return load;assert.equal(JSON.parse(input.history.at(-1)!.content).ok,true);return reply;}}),()=>false);
  assert.deepEqual(await snapshot(f.root),before,'legacy inference is read-only, not a saved mod choice or canonical-file migration');
 }finally{await rm(f.base,{recursive:true,force:true});}
});
for(const disposition of ['invalid','canceled'] as const)test('restricted '+disposition+' task does not initialize an absent config directory',async()=>{
 const f=await fixture();try{
  await rm(join(f.root,'config'),{recursive:true});const before=await snapshot(f.root);let called=false;
  const invoke=()=>f.runPeerTask(f.root,disposition==='invalid'?'../invalid':'matrix','Synthetic absent config',()=>{called=true;throw Error('Provider must not initialize');},()=>disposition==='canceled');
  if(disposition==='invalid')await assert.rejects(invoke());else assert.equal((await invoke()).state,'TASK_STATE_CANCELED');
  assert.equal(called,false);assert.deepEqual(await snapshot(f.root),before);assert.equal(existsSync(join(f.root,'config')),false);
 }finally{await rm(f.base,{recursive:true,force:true});}
});
