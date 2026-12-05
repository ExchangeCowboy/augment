import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp,symlink,appendFile} from 'node:fs/promises';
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
