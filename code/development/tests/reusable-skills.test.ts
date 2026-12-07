import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_TEST_PRODUCT??new URL('../..',import.meta.url).pathname);
const load=(path:string)=>import(pathToFileURL(join(product,path)).href);
const {Skills}=await load('app/skills.ts'),{Tools}=await load('app/tools.ts'),{ModRegistry}=await load('app/mods.ts'),{Agent}=await load('app/agent.ts');
async function fixture(reader=true,writer=true,level=5){
 const root=await mkdtemp(join(tmpdir(),'augment-learning-'));await mkdir(join(root,'config'));await mkdir(join(root,'workspace'));
 await writeFile(join(root,'config/augment.toml'),`[access]\nlevel=${level}\n`);
 const registry=new ModRegistry(join(product,'mods'),join(root,'config'),{readOnly:true});
 await writeFile(join(root,'config/mods.toml'),'[mods]\n'+registry.statuses().map((s:any)=>`${s.id}=${(s.id==='load-skill'&&reader)||(['edit-file','run-command'].includes(s.id)&&writer)}\n`).join(''));
 const create=()=>new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace'),toolRoot:join(product,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
 return {root,create};
}
function tool(tool:string,args:any){return {kind:'tool',tool,arguments:args};}
function last(input:any){const r=JSON.parse(input.history.at(-1).content);assert.equal(r.ok,true,r.error);return r.data;}
test('ordinary offline Agent turn authors, discovers, loads, improves; fresh session reuses persisted skill',async()=>{
 const f=await fixture();try{
 const file=join(f.root,'skills/custom/verified-procedure/SKILL.md');
 const content='---\nname: verified-procedure\ndescription: "Use when checking the fixture procedure."\n---\n\n# Verified procedure\n\nCheck the result before reuse.\n';
 let step=-1,initialHash='';const t=f.create();
 const provider={next:async(input:any)=>{
  assert.ok(input.instructions.includes(JSON.stringify(join(f.root,'skills/custom'))));
  assert.match(input.instructions,/During ordinary authorized work, autonomously create or improve/);
  assert.match(input.instructions,/Do not wait for an explicit request/);
  assert.ok(!input.tools.some((s:any)=>/save.skill/.test(s.name)));
  assert.ok(!input.instructions.includes('"name":"skill-management"'));
  switch(step++){
   case -1:return tool('load-skill',{name:'apply-patch-use'});
   case 0:return tool('edit-file',{patch:`*** Begin Patch\n*** Add File: ${file}\n${content.trimEnd().split('\n').map(s=>'+'+s).join('\n')}\n*** End Patch`});
   case 1:last(input);assert.match(input.instructions,/"name":"verified-procedure"/);return tool('load-skill',{name:'verified-procedure'});
   case 2:initialHash=last(input).hash;return tool('edit-file',{patch:`*** Begin Patch\n*** Update File: ${file}\n@@\n-Check the result before reuse.\n+Check the result before reuse. Preserve the proven fix.\n*** End Patch`});
   case 3:last(input);return tool('load-skill',{name:'verified-procedure'});
   default:{const data=last(input);assert.notEqual(data.hash,initialHash);assert.match(data.content,/Preserve the proven fix/);return {kind:'reply',message:'Offline persistence verified'};}
  }
 }};
 assert.equal(await new Agent({tools:t,personality:'Custom owner identity',provider}).run('Investigate the recurring fixture failure.'),'Offline persistence verified');
 assert.match(await readFile(file,'utf8'),/Preserve the proven fix/);
 assert.equal((await t.skills.catalog()).filter((s:any)=>s.name==='verified-procedure').length,1);
 const restarted=f.create();let calls=0;
 await new Agent({tools:restarted,personality:'Fresh owner session',provider:{next:async(input:any)=>{
  if(!calls++){assert.match(input.instructions,/"name":"verified-procedure"/);return tool('load-skill',{name:'verified-procedure'});}
  assert.match(last(input).content,/Preserve the proven fix/);return {kind:'reply',message:'Reused persisted instructions'};
 }}}).run('Check that recurring procedure again.');
 assert.equal(calls,2);assert.ok(restarted.loaded.has('verified-procedure'));
 const childCode=`
  import assert from 'node:assert/strict';import {join} from 'node:path';
  import {Skills} from ${JSON.stringify(pathToFileURL(join(product,'app/skills.ts')).href)};
  import {Tools} from ${JSON.stringify(pathToFileURL(join(product,'app/tools.ts')).href)};
  import {ModRegistry} from ${JSON.stringify(pathToFileURL(join(product,'app/mods.ts')).href)};
  import {Agent} from ${JSON.stringify(pathToFileURL(join(product,'app/agent.ts')).href)};
  const root=${JSON.stringify(f.root)},product=${JSON.stringify(product)};
  const tools=new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:join(root,'workspace'),toolRoot:join(product,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
  let calls=0;const agent=new Agent({tools,personality:'Restarted process',provider:{next:async input=>{
   if(!calls++){assert.match(input.instructions,/\"name\":\"verified-procedure\"/);return {kind:'tool',tool:'load-skill',arguments:{name:'verified-procedure'}};}
   const result=JSON.parse(input.history.at(-1).content);assert.equal(result.ok,true);assert.match(result.data.content,/Preserve the proven fix/);return {kind:'reply',message:'Persisted across process restart'};
  }}});assert.equal(await agent.run('Reuse the learned procedure.'),'Persisted across process restart');assert.equal(calls,2);
 `;
 const child=spawnSync(process.execPath,['--input-type=module','-e',childCode],{encoding:'utf8',timeout:10000});
 assert.equal(child.status,0,child.stderr);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
test('reader off rejects shell authoring without changing settings or owner library',async()=>{
 const f=await fixture(false,true);try{let step=0;const t=f.create();const before=await readFile(join(f.root,'config/mods.toml'),'utf8');
 const file=join(f.root,'skills/custom/shell-procedure/SKILL.md');const text='---\nname: shell-procedure\ndescription: Reusable shell check\n---\n\nInspect actual output.\n';
 await new Agent({tools:t,personality:'Ordinary work',provider:{next:async(input:any)=>{
  assert.match(input.instructions,/autonomously create or improve/);assert.match(input.instructions,/reader is disabled/);
  assert.ok(!input.tools.some((s:any)=>s.name==='load-skill'));
  if(!step++)return tool('run-command',{command:`mkdir -p '${join(f.root,'skills/custom/shell-procedure')}'; printf %s '${text}' > '${file}'; cat '${file}'`});
  const denied=JSON.parse(input.history.at(-1).content);assert.equal(denied.ok,false);assert.match(denied.error,/Required capability load-skill is disabled/);return {kind:'reply',message:'Reader prerequisite refused; no shell executed'};
 }}}).run('Resolve a recurring shell issue.');
 await assert.rejects(readFile(file,'utf8'),{code:'ENOENT'});assert.ok(!(await f.create().skills.catalog()).some((s:any)=>s.name==='shell-procedure'));
 assert.equal(await readFile(join(f.root,'config/mods.toml'),'utf8'),before);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
test('enabled reader authorizes real shell authoring and restart reloads the persisted procedure',async()=>{
 const f=await fixture(true,true);try{const file=join(f.root,'skills/custom/shell-procedure/SKILL.md'),text='---\nname: shell-procedure\ndescription: Reusable shell check\n---\n\nInspect actual output.\n';let step=0;
 await new Agent({tools:f.create(),personality:'Ordinary work',provider:{next:async(input:any)=>{
  if(step++===0)return tool('load-skill',{name:'command-runner-use'});
  if(step===2){last(input);return tool('run-command',{command:`mkdir -p '${join(f.root,'skills/custom/shell-procedure')}'; printf %s '${text}' > '${file}'; cat '${file}'`});}
  assert.equal(last(input).exitCode,0);return {kind:'reply',message:'Actual shell authoring verified'};
 }}}).run('Resolve a recurring shell issue.');assert.equal(await readFile(file,'utf8'),text);
 const restarted=f.create();assert.ok((await restarted.skills.catalog()).some((s:any)=>s.name==='shell-procedure'));const loaded=await restarted.execute('load-skill',{name:'shell-procedure'});assert.equal(loaded.ok,true,loaded.error);assert.equal(loaded.data.content,text);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
for(const mode of ['all-off','workspace-only'])test('skill learning respects '+mode,async()=>{
 const f=await fixture(false,mode!=='all-off',mode==='workspace-only'?1:5);try{
 const t=f.create(),before=await readFile(join(f.root,'config/mods.toml'),'utf8');
 assert.equal(await new Agent({tools:t,personality:'Owner identity preserved',provider:{next:async(input:any)=>{
  assert.match(input.instructions,/No available authoring tool or writable owner-library scope/);assert.doesNotMatch(input.instructions,/autonomously create or improve/);return {kind:'reply',message:'Plain chat works'};
 }}}).run('hello'),'Plain chat works');
 assert.ok(!(await t.skills.catalog()).some((s:any)=>s.name==='verified-procedure'));assert.equal(await readFile(join(f.root,'config/mods.toml'),'utf8'),before);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
