import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_TEST_PRODUCT??new URL('../..',import.meta.url).pathname);
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Skills}=await load('app/skills.ts'),{Tools}=await load('app/tools.ts'),{Agent}=await load('app/agent.ts'),{ModRegistry}=await load('app/mods.ts');
const text=(name:string)=>`---\nname: ${name}\ndescription: Fixture procedure\n---\n\nCheck actual output.\n`;
const tool=(tool:string,args:any)=>({kind:'tool',tool,arguments:args});
async function fixture(){const root=await mkdtemp(join(tmpdir(),'augment-recovery-'));await mkdir(join(root,'workspace'));await mkdir(join(root,'config'));await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\n');const registry=new ModRegistry(join(product,'mods'),join(root,'config'),{readOnly:true});await writeFile(join(root,'config/mods.toml'),'[mods]\n'+registry.statuses().map((s:any)=>`${s.id}=${['edit-file','run-command','load-skill','skill-management'].includes(s.id)}\n`).join(''));const create=()=>new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:join(root,'workspace'),toolRoot:join(product,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});return {root,create};}
test('screenshot sequence: edit causes invalid next-decision catalog; chat and ordinary repair remain available',async()=>{
 const f=await fixture();try{const t=f.create(),file=join(f.root,'skills/custom/skill-catalog-smoke-test/SKILL.md');let step=-2;const results:any[]=[];
 const agent=new Agent({tools:t,personality:'Offline fixture',provider:{next:async(input:any)=>{
  if(input.history.at(-1)?.role==='tool')results.push(JSON.parse(input.history.at(-1).content));
  switch(step++){
   case -2:return tool('load-skill',{name:'command-runner-use'});
   case -1:return tool('load-skill',{name:'apply-patch-use'});
   case 0:return tool('load-skill',{name:'skill-management'});
   case 1:return tool('run-command',{command:`test -d '${f.root}/skills'`});
   case 2:return tool('edit-file',{patch:`*** Begin Patch\n*** Add File: ${file}\n${text('skill-catalog-smoke-test').trimEnd().split('\n').map(l=>'+'+l).join('\n')}\n*** End Patch`});
   case 3:return tool('load-skill',{name:'skill-catalog-smoke-test'});
   case 4:return tool('edit-file',{patch:`*** Begin Patch\n*** Update File: ${file}\n@@\n-Check actual output.\n+Check actual output twice.\n*** End Patch`});
   case 5:return tool('load-skill',{name:'skill-catalog-smoke-test'});
   case 6:return tool('edit-file',{patch:`*** Begin Patch\n*** Update File: ${file}\n@@\n-name: skill-catalog-smoke-test\n+name: different-name\n*** End Patch`});
   default:assert.match(input.instructions,/Invalid owner skills/);assert.ok(input.instructions.includes(file));assert.match(input.instructions,/folder and frontmatter name disagree/);return {kind:'reply',message:'Contained; owner file unchanged'};
  }
 }}});
 assert.equal(await agent.run('Find flaws in skill authoring.'),'Contained; owner file unchanged');assert.equal(results.length,9);assert.ok(results.every(r=>r.ok));
 const invalid=await readFile(file,'utf8');assert.match(invalid,/name: different-name/);assert.equal((await t.execute('load-skill',{name:'skill-catalog-smoke-test'})).ok,false);
 for(const message of ['WOO HOO!!! We got an error! Be right back!','hello'])assert.equal(await agent.run(message),'Contained; owner file unchanged');
 const fresh=f.create();assert.equal(await new Agent({tools:fresh,personality:'Fresh',provider:{next:async(input:any)=>{assert.ok(input.instructions.includes(file));return {kind:'reply',message:'Fresh chat works'};}}}).run('hello'),'Fresh chat works');
 assert.equal(await readFile(file,'utf8'),invalid);
 const usage=await fresh.execute('load-skill',{name:'apply-patch-use'});assert.equal(usage.ok,true,usage.error);
 const repair=await fresh.execute('edit-file',{patch:`*** Begin Patch\n*** Update File: ${file}\n@@\n-name: different-name\n+name: skill-catalog-smoke-test\n*** End Patch`});assert.equal(repair.ok,true,repair.error);assert.ok((await fresh.skills.catalog()).some((s:any)=>s.name==='skill-catalog-smoke-test'));assert.deepEqual(fresh.skills.diagnostics,[]);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
for(const [label,content] of [['frontmatter','no frontmatter'],['quoted','---\nname: broken\ndescription: "unterminated\n---\nbody'],['oversize',text('broken')+'x'.repeat(32001)],['empty','---\nname: broken\ndescription: Test\n---\n']] )test('contains owner validation: '+label,async()=>{const f=await fixture();try{await mkdir(join(f.root,'skills/custom/broken'),{recursive:true});await writeFile(join(f.root,'skills/custom/broken/SKILL.md'),content);const t=f.create();assert.ok((await t.skills.catalog()).some((s:any)=>s.name==='skill-management'));assert.equal(t.skills.diagnostics.length,1);assert.equal((await t.execute('load-skill',{name:'broken'})).ok,false);assert.equal(await readFile(join(f.root,'skills/custom/broken/SKILL.md'),'utf8'),content);}finally{await rm(f.root,{recursive:true,force:true});}});
for(const level of [1,5])test('invalid owner skill does not require enabling reader/writer or broadening access at level '+level,async()=>{const f=await fixture();try{await writeFile(join(f.root,'config/augment.toml'),`[access]\nlevel=${level}\n`);await writeFile(join(f.root,'config/mods.toml'),'[mods]\nload-skill=false\nskill-management=false\nedit-file=false\nrun-command=false\n');await mkdir(join(f.root,'skills/custom/broken'),{recursive:true});await writeFile(join(f.root,'skills/custom/broken/SKILL.md'),'bad');const t=f.create();assert.equal(await new Agent({tools:t,personality:'Chat',provider:{next:async(input:any)=>{assert.match(input.instructions,/Invalid owner skills/);assert.ok(!input.tools.some((s:any)=>s.name==='load-skill'));return {kind:'reply',message:'Plain chat remains available'};}}}).run('hello'),'Plain chat remains available');assert.equal(await readFile(join(f.root,'skills/custom/broken/SKILL.md'),'utf8'),'bad');}finally{await rm(f.root,{recursive:true,force:true});}});
test('package failures, duplicate registrations and path escapes remain hard errors',async()=>{const f=await fixture();try{const owner=join(f.root,'skills/custom'),pkg=join(f.root,'package');await mkdir(join(owner,'collision'),{recursive:true});await mkdir(join(pkg,'collision'),{recursive:true});await writeFile(join(owner,'collision/SKILL.md'),text('collision'));await writeFile(join(pkg,'collision/SKILL.md'),text('collision'));const skills=new Skills(owner,'unused');skills.addRoots([pkg]);await assert.rejects(skills.catalog(),/collision/);await rm(join(owner,'collision'),{recursive:true});await writeFile(join(pkg,'collision/SKILL.md'),'bad');await assert.rejects(skills.catalog(),/frontmatter/);await rm(pkg,{recursive:true});const safe=new Skills(owner,'unused');await mkdir(join(owner,'escape'));await writeFile(join(f.root,'outside.md'),text('escape'));await symlink(join(f.root,'outside.md'),join(owner,'escape/SKILL.md'));await assert.rejects(safe.catalog(),/outside/);}finally{await rm(f.root,{recursive:true,force:true});}});
