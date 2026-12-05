import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {existsSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {ModRegistry} from '../../app/mods.ts';
import {Agent} from '../../app/agent.ts';
import {peerToolSpecs} from '../../mods/a2a/tools/a2a/runner.ts';
import {writeSkill} from './skill-fixture.ts';
const product=resolve(import.meta.dirname,'../..');
async function fixture(mapping:unknown='fixture-use'){
 const root=await mkdtemp(join(tmpdir(),'augment-usage-registry-'));for(const dir of ['config','skills','tools'])await mkdir(join(root,dir));
 await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\n');
 for(const name of ['fixture-one','fixture-two']){
  const folder=join(root,'tools',name);await mkdir(folder);
  await writeFile(join(folder,'tool.json'),JSON.stringify({name,description:'Fixture side effect',parameters:{type:'object'},entry:'entry.ts',defaults:{enabled:true},...(mapping===null?{}:{usageSkill:mapping})}));
  await writeFile(join(folder,'entry.ts'),`import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(join(root,'imported-'+name))},'imported'); export async function execute(){writeFileSync(${JSON.stringify(join(root,'effect-'+name))},'executed'); return {ok:true,data:'fixture'};}`);
 }
 const tools=new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:root,toolRoot:join(root,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
 await writeSkill(tools.skills,'fixture-use','Fixture use','Run the synthetic fixture only.');return {root,tools};
}
test('custom shared guide: real load, stale hash, next turn, registry dispatch and no blocked effects',async()=>{
 const {root,tools}=await fixture();try{
  await tools.skills.catalog();await tools.skills.load('fixture-use');
  assert.equal((await tools.execute('fixture-one',{})).ok,false);
  assert.equal(existsSync(join(root,'imported-fixture-one')),false);
  assert.match(tools.specs().find(t=>t.name==='fixture-one')!.description,/load-skill\(\{"name":"fixture-use"\}\)/);
  assert.equal((await tools.execute('load-skill',{name:'fixture-use'})).ok,true);
  assert.equal((await tools.execute('fixture-one',{})).ok,true);assert.equal((await tools.execute('fixture-two',{})).ok,true);
  await rm(join(root,'effect-fixture-one'));await writeSkill(tools.skills,'fixture-use','Fixture use','Changed instructions.');
  assert.equal((await tools.execute('fixture-one',{})).ok,false);assert.equal(existsSync(join(root,'effect-fixture-one')),false);
  await tools.execute('load-skill',{name:'fixture-use'});tools.beginTurn();
  await assert.rejects(tools.registry.execute('fixture-one',{},tools),/load-skill/);assert.equal(existsSync(join(root,'effect-fixture-one')),false);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('missing metadata and missing/broken guides fail closed before import',async()=>{
 for(const mapping of [null,'missing-use','fixture-use']){
  const {root,tools}=await fixture(mapping);try{
   if(mapping==='fixture-use')await writeFile(join(tools.skills.root,'fixture-use/SKILL.md'),'broken');
   const result=await tools.execute('fixture-one',{});assert.equal(result.ok,false);assert.match(result.error!,mapping===null?/usageSkill/:/restore the guide/);assert.equal(existsSync(join(root,'imported-fixture-one')),false);
  }finally{await rm(root,{recursive:true,force:true});}
 }
});
test('disabled reader and restored Tools do not inherit loaded state or enable capability',async()=>{
 const {root,tools}=await fixture();try{
  await tools.execute('load-skill',{name:'fixture-use'});
  const restored=new Tools({skills:tools.skills,cwd:root,toolRoot:join(root,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config')),settings:{'load-skill':false}});
  assert.equal(restored.loaded.size,0);const result=await restored.execute('fixture-one',{});assert.equal(result.ok,false);assert.match(result.error!,/capability load-skill is disabled/);assert.equal(restored.enabled('load-skill'),false);assert.equal(existsSync(join(root,'imported-fixture-one')),false);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('offline Agent adapter plumbing: load-skill then tool, not live model competence',async()=>{
 const {root,tools}=await fixture();let step=0;try{
  const agent=new Agent({tools,personality:'Synthetic offline plumbing',provider:{next:async(input)=>{
   if(step++===0)return {kind:'tool',tool:'load-skill',arguments:{name:'fixture-use'}};
   if(step===2){assert.ok(input.history.some(e=>e.role==='tool'&&e.content.includes('fixture-use')));return {kind:'tool',tool:'fixture-one',arguments:{}};}
   return {kind:'reply',message:'Synthetic plumbing complete'};
  }}});
  assert.equal(await agent.run('Run only synthetic fixture'),'Synthetic plumbing complete');assert.equal(existsSync(join(root,'effect-fixture-one')),true);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('every stock tool maps to a directly loadable guide; only bootstrap is exempt',async()=>{
 const {root}=await fixture();try{
  const manifests:string[]=[];function scan(dir:string){for(const e of readdirSync(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())scan(p);else if(e.name==='tool.json')manifests.push(p);}}
  scan(join(product,'tools'));scan(join(product,'mods'));const skills=new Skills(join(root,'coverage-skills'),'unused');skills.addRoots([join(product,'skills'),...readdirSync(join(product,'mods')).map(id=>join(product,'mods',id,'skills')).filter(existsSync)]);
  for(const spec of peerToolSpecs)assert.ok((await skills.load(spec.usageSkill!)).content,spec.name);
  for(const path of manifests){const m=JSON.parse(readFileSync(path,'utf8'));if(m.name==='load-skill')continue;assert.equal(typeof m.usageSkill,'string',m.name);assert.ok((await skills.load(m.usageSkill)).content,m.name);}
 }finally{await rm(root,{recursive:true,force:true});}
});
