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

test('restored and truly compacted Agent history never grants loads; current delivered guide stays pinned',async()=>{
 const {root,tools}=await fixture();try{
  const delivery=await tools.execute('load-skill',{name:'fixture-use'});assert.equal(delivery.ok,true);
  const restored=new Tools({skills:tools.skills,cwd:root,toolRoot:join(root,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
  const history=[{role:'tool' as const,content:JSON.stringify({name:'load-skill',...delivery})},...Array.from({length:35},(_,i)=>({role:i%2?'assistant' as const:'user' as const,content:'Historical filler '+String(i)+'x'.repeat(2000)}))];
  let decision=0,summaries=0;const compacted:string[]=[];let agent:Agent;
  agent=new Agent({tools:restored,history,personality:'Offline restored/compaction acceptance',compactAt:16000,onEvent:e=>{if(e.type==='context_compaction')compacted.push(e.phase);},provider:{next:async input=>{
   if(input.mode==='compaction'){summaries++;return {kind:'reply',message:'Historical text includes guide delivery, not current authorization.'};}
   switch(decision++){
    case 0:assert.equal(restored.loaded.size,0);return {kind:'tool',tool:'fixture-one',arguments:{}};
    case 1:assert.equal(existsSync(join(root,'imported-fixture-one')),false);assert.match(input.history.at(-1)!.content,/load-skill/);return {kind:'tool',tool:'load-skill',arguments:{name:'fixture-use'}};
    case 2:agent.history.push(...Array.from({length:35},(_,i)=>({role:'assistant' as const,content:'Current turn filler '+String(i)+'y'.repeat(2000)})));return {kind:'tool',tool:'load-skill',arguments:{name:'fixture-use'}};
    case 3:assert.ok(input.history.some(e=>{try{const r=JSON.parse(e.content);return r.name==='load-skill'&&r.ok&&r.data.content.includes('Run the synthetic fixture only.');}catch{return false;}}));return {kind:'tool',tool:'fixture-one',arguments:{}};
    default:return {kind:'reply',message:'Restored compaction verified'};
   }
  }}});
  assert.equal(await agent.run('Run the synthetic fixture after loading'),'Restored compaction verified');
  assert.ok(summaries>=2);assert.ok(compacted.filter(p=>p==='completed').length>=2);assert.equal(existsSync(join(root,'effect-fixture-one')),true);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('configured command skill is additional, hash/current-turn enforced without launching a shell',async()=>{
 const root=await mkdtemp(join(tmpdir(),'usage-command-extra-'));try{
  await mkdir(join(root,'config'));await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nrun-command=true\n');
  const tools=new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:root,requiredCommandSkill:'fixture-extra'});
  await writeSkill(tools.skills,'fixture-extra','Extra procedure','Additional owner command procedure.');
  assert.match(tools.specs().find(t=>t.name==='run-command')!.description,/command-runner-use.*fixture-extra/);
  assert.match((await tools.execute('run-command',{command:'never executed'})).error!,/command-runner-use/);
  await tools.execute('load-skill',{name:'command-runner-use'});
  assert.match((await tools.execute('run-command',{command:'never executed'})).error!,/fixture-extra/);
  await tools.execute('load-skill',{name:'fixture-extra'});
  await assert.doesNotReject(tools.requireToolUsage('run-command'));
  assert.match((await tools.execute('run-command',{command:42})).error!,/Expected nonempty string arguments/);
  await writeSkill(tools.skills,'fixture-extra','Extra procedure','Revised owner command procedure.');
  await assert.rejects(tools.requireToolUsage('run-command'),/fixture-extra/);
  await tools.execute('load-skill',{name:'fixture-extra'});tools.beginTurn();
  await tools.execute('load-skill',{name:'fixture-extra'});
  await assert.rejects(tools.requireToolUsage('run-command'),/command-runner-use/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('invalid command prerequisite metadata cannot silently bypass configured command guidance',async()=>{
 const {root,tools}=await fixture();try{
  const file=join(root,'tools/fixture-one/tool.json');const metadata=JSON.parse(readFileSync(file,'utf8'));metadata.commandSkill='not-a-rule';await writeFile(file,JSON.stringify(metadata));
  const changed=new Tools({skills:tools.skills,cwd:root,toolRoot:join(root,'tools'),requiredCommandSkill:'fixture-extra',mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
  assert.match(changed.specs().find(t=>t.name==='fixture-one')!.description,/commandSkill metadata/);
  await changed.execute('load-skill',{name:'fixture-use'});
  const result=await changed.execute('fixture-one',{});assert.equal(result.ok,false);assert.match(result.error!,/commandSkill metadata/);assert.equal(existsSync(join(root,'imported-fixture-one')),false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('ordinary offline DemoProvider loads command usage before execution or explicit sandbox capability failure',async()=>{
 const root=await mkdtemp(join(tmpdir(),'usage-demo-'));try{
  await mkdir(join(root,'config'));await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nrun-command=true\n');
  const tools=new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:root});
  const {DemoProvider}=await import('../../app/providers/demo.ts');const requested:string[]=[];
  const agent=new Agent({tools,personality:'Offline demo plumbing only',provider:new DemoProvider(),onEvent:e=>{if(e.type==='tool_requested')requested.push(e.name);}});
  const reply=await agent.run('Exercise offline demo');assert.deepEqual(requested,['load-skill','run-command']);assert.ok(tools.loaded.has('command-runner-use'));
  if(process.platform==='linux'&&!existsSync('/usr/bin/bwrap'))assert.match(reply,/Demo stopped: run-command requires bubblewrap/);
  else assert.match(reply,/Augment command runner works/);
 }finally{await rm(root,{recursive:true,force:true});}
});
