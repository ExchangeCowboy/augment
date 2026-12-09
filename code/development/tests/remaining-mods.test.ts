import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {ModRegistry} from '../../app/mods.ts';
import {Agent} from '../../app/agent.ts';
import {parseConfig} from '../../app/config.ts';
import {preserveInstallation} from '../../app/installation-state.ts';
import {writeSkill} from './skill-fixture.ts';
import {createHash} from 'node:crypto';
const product=resolve(import.meta.dirname,'../..');
const batch=['a2a','run-command','edit-file','teach-agent','update-soul','update-user'];
const oldNames:Record<string,string>={'run-command':'run_command','edit-file':'apply_patch','teach-agent':'teach','update-soul':'update_soul','update-user':'update_user',onboarding:'complete_onboarding',a2a:'a2a'};
test('model prose never saves setup; reviewed owner confirmation does',()=>isolated(async root=>{
 const agent=new Agent({tools:tools(root),personality:'Offline',provider:{next:async()=>({kind:'reply',message:'Setup is complete.'})}});
 assert.equal(await agent.run('Finish setup'),'Setup is complete.');assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run = true/);assert.equal(agent.onboarding.active,false);
 await agent.onboarding.start();const proposal={soul:'# Soul\nName: FixtureAgent\nAgreed identity.',user:'# User\nAgreed notes.'};
 agent.provider={next:async()=>({kind:'reply',message:'Review both documents.\n```augment-onboarding\n'+JSON.stringify(proposal)+'\n```'})};
 assert.match(await agent.run('Prepare the agreed documents'),/Nothing saved yet/);assert.equal(await readFile(join(root,'identity/soul.md'),'utf8'),'# Soul\nOriginal.\n');
 assert.match(await agent.onboarding.confirm(),/durably complete/);assert.equal(await readFile(join(root,'identity/soul.md'),'utf8'),proposal.soul);assert.equal(await readFile(join(root,'identity/user.md'),'utf8'),proposal.user);assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run = false/);assert.equal(agent.onboarding.active,false);
}));

async function fixture(){const root=await mkdtemp(join(tmpdir(),'remaining-mods-'));for(const p of ['config','identity','skills','workspace','tools'])await mkdir(join(root,p));await writeFile(join(root,'config/augment.toml'),'# preserve\n[onboarding]\nfirst_run = true # pending\n[provider]\n');await writeFile(join(root,'identity/soul.md'),'# Soul\nOriginal.\n');await writeFile(join(root,'identity/user.md'),'# User\n');return root;}
async function choices(root:string,enabled:string[]){const m=new ModRegistry(join(product,'mods'),join(root,'config'));await m.setChoices(Object.fromEntries(m.statuses().map(s=>[s.id,enabled.includes(s.id)])));}
function tools(root:string,settings={},firstRun?:boolean){return new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace'),settings,firstRun});}
async function isolated(work:(root:string)=>Promise<void>){const root=await fixture();try{await work(root);}finally{await rm(root,{recursive:true,force:true});}}
test('fresh batch uses selected defaults; explicit disabled packages do not import; empty core chat has zero tools',()=>isolated(async root=>{
 let t=tools(root);for(const id of batch){const s=t.mods!.statuses().find(s=>s.id===id)!;assert.equal(s.error,null);assert.equal(s.running,!['a2a','teach-agent'].includes(id));}
 await choices(root,[]);
 const script=`import {registerHooks} from 'node:module';registerHooks({load(url,c,next){if(url.includes('/mods/'))throw Error('Disabled package imported: '+url);return next(url,c);}});const {Tools}=await import(${JSON.stringify(new URL('../../app/tools.ts',import.meta.url).href)});const {Skills}=await import(${JSON.stringify(new URL('../../app/skills.ts',import.meta.url).href)});const {Agent}=await import(${JSON.stringify(new URL('../../app/agent.ts',import.meta.url).href)});const t=new Tools({skills:new Skills(${JSON.stringify(root+'/skills')},'unused'),cwd:${JSON.stringify(root)},toolRoot:${JSON.stringify(root+'/tools')}});const a=new Agent({tools:t,personality:'Offline',provider:{next:async input=>{if(input.tools.length)throw Error('Unexpected tools');return {kind:'reply',message:'plain chat'};}}});if(await a.run('hello')!=='plain chat')throw Error('No chat');if(await a.startOnboarding()!==undefined)throw Error('Unexpected onboarding');`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',timeout:15000});assert.equal(result.status,0,result.stderr);
}));
for(const id of batch)test('exact legacy choice migration: '+id,()=>isolated(async root=>{
 const old=oldNames[id];await writeFile(join(root,`config/${old}.toml`),'# owner choice\nenabled = false\n');let t=tools(root);assert.equal(t.mods!.statuses().find(s=>s.id===id)!.running,false);
 await rm(join(root,'config/mods.toml'));await writeFile(join(root,`config/${old}.toml`),'# owner choice\nenabled = true\n');t=tools(root);assert.equal(t.mods!.statuses().find(s=>s.id===id)!.running,true);
 const name=id==='onboarding'?'onboarding-tool':id;assert.equal(t.enabled(name),true);if(old!==name)assert.equal(await readFile(join(root,`config/${name}.toml`),'utf8'),'# owner choice\nenabled = true\n');
 const disabled=tools(root,{[old]:false});assert.equal(disabled.enabled(name),false);
 await t.mods!.setEnabled(id,false);assert.equal(t.enabled(name),true);t=tools(root);assert.equal(t.enabled(name),false);
}));
test('renamed actual offline dispatch retains patch, shell, profile and profiler/hash safeguards',()=>isolated(async root=>{
 await choices(root,[...batch,'load-skill']);const t=tools(root);for(const name of ['command-runner-use','apply-patch-use','update-user-use','a2a-use'])assert.equal((await t.execute('load-skill',{name})).ok,true);
 for(const old of ['run_command','apply_patch','teach','update_soul','update_user','complete_onboarding'])assert.equal(t.registry.has(old),false);
 let result=await t.execute('run-command',{command:'printf remaining-mods',goal:'offline probe'});assert.equal(result.ok,true,result.error);assert.equal((result.data as any).stdout,'remaining-mods');
 result=await t.execute('edit-file',{patch:'*** Begin Patch\n*** Add File: probe.txt\n+original\n*** End Patch'});assert.equal(result.ok,true,result.error);
 result=await t.execute('edit-file',{patch:'*** Begin Patch\n*** Update File: probe.txt\n@@\n-original\n+changed\n*** End Patch'});assert.equal(result.ok,true,result.error);assert.equal(await readFile(join(root,'workspace/probe.txt'),'utf8'),'changed\n');
 assert.equal((await t.execute('edit-file',{patch:'*** Begin Patch\n*** Update File: probe.txt\n@@\n-wrong\n+bad\n*** End Patch'})).ok,false);
 assert.equal((await t.execute('edit-file',{patch:'*** Begin Patch\n*** Add File: ../identity/soul.md\n+bypass\n*** End Patch'})).ok,false);
 assert.equal((await t.execute('update-user',{content:'# User\nOffline fixture.'})).ok,true);assert.match(await readFile(join(root,'identity/user.md'),'utf8'),/Offline fixture/);
 assert.equal((await t.execute('update-user',{content:'x'.repeat(4000)})).ok,false);
 assert.equal((await t.execute('update-soul',{content:'# Soul\nRevised.'})).ok,false);
 await writeSkill(t.skills,'augment-core-profiler','Profiler','Preserve character.');assert.equal((await t.execute('load-skill',{name:'augment-core-profiler'})).ok,true);
 assert.equal((await t.execute('update-soul',{content:'# Soul\nRevised.'})).ok,true);
 await writeSkill(t.skills,'augment-core-profiler','Profiler','New current procedure.');assert.equal((await t.execute('update-soul',{content:'# Soul\nStale.'})).ok,false);
 const gated=tools(root);gated.requiredCommandSkill='command-runner-use';assert.equal((await gated.execute('run-command',{command:'printf blocked'})).ok,false);await gated.execute('load-skill',{name:'command-runner-use'});assert.equal((await gated.execute('run-command',{command:'printf permitted'})).ok,true);
 assert.equal((await t.execute('a2a',{action:'peers'})).ok,true);assert.equal((await t.execute('a2a',{action:'arbitrary',url:'http://example.invalid'})).ok,false);
 assert.equal((await t.execute('teach-agent',{action:'permit',peer:'unknown',id:'test',paths:['Lesson.md'],demonstration:'Test'})).ok,false);
 const agent=new Agent({tools:t,personality:'Offline',provider:{next:async input=>{if(!input.instructions.includes('budget exhausted: true'))assert.ok(input.tools.some(t=>t.name==='edit-file'));if(!t.loaded.has('apply-patch-use'))return {kind:'tool',tool:'load-skill',arguments:{name:'apply-patch-use'}};return {kind:'tool',tool:'edit-file',arguments:{patch:'*** Begin Patch\n*** Add File: via-agent.txt\n+actual dispatch\n*** End Patch'}};}},maxSteps:2});await assert.rejects(agent.run('Write fixture'),/decision limit/);assert.equal(await readFile(join(root,'workspace/via-agent.txt'),'utf8'),'actual dispatch\n');
}));
test('retired onboarding mod is inert; explicit owner setup cancels and repeats safely',()=>isolated(async root=>{
 await choices(root,['load-skill']);const a=tools(root,{},true),b=tools(root,{},true);
 for(const t of [a,b]){assert.ok(!t.specs().some(s=>s.name==='onboarding-tool'));assert.deepEqual(await t.automaticSkills(),[]);assert.equal((await t.execute('onboarding-tool',{})).ok,false);}
 const agent=new Agent({tools:a,personality:'Offline',provider:{next:async()=>({kind:'reply',message:'chat'})}});assert.equal(await agent.startOnboarding(),undefined);const before=await readFile(join(root,'config/augment.toml'),'utf8');
 const proposal='```augment-onboarding\n'+JSON.stringify({soul:'# Soul\nReviewed identity',user:'# User\nReviewed notes'})+'\n```';
 await agent.onboarding.start();agent.onboarding.capture(proposal);agent.onboarding.cancel();await assert.rejects(agent.onboarding.confirm(),/No active reviewed/);assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),before);
 await agent.onboarding.start();agent.onboarding.capture(proposal);await agent.onboarding.confirm();await agent.onboarding.start();assert.equal(agent.onboarding.active,true);agent.onboarding.cancel();assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run = false/);
}));

test('enable/disable freezes dispatch and catalog until restart, including optional awareness',()=>isolated(async root=>{
 await choices(root,[...batch,'load-skill']);let t=tools(root);await t.execute('load-skill',{name:'a2a-use'});await t.execute('load-skill',{name:'command-runner-use'});assert.equal((await t.execute('a2a',{action:'inbox'})).ok,true);
 await t.mods!.setChoices(Object.fromEntries(batch.map(id=>[id,false])));assert.equal((await t.execute('run-command',{command:'printf still-running'})).ok,true);assert.ok((await t.skills.catalog()).some(s=>s.name==='augment-teach'));
 t=tools(root);for(const name of ['a2a','run-command','edit-file','teach-agent','update-soul','update-user','onboarding-tool'])assert.equal(t.enabled(name),false);assert.equal(await t.inboundSnapshot(),undefined);assert.ok(!(await t.skills.catalog()).some(s=>s.name==='augment-teach'));
 await t.mods!.setChoices(Object.fromEntries(batch.map(id=>[id,true])));assert.equal(t.enabled('run-command'),false);t=tools(root);await t.execute('load-skill',{name:'command-runner-use'});assert.equal((await t.execute('run-command',{command:'printf restored'})).ok,true);
}));
test('local old-layout preservation retires exact executables and stock guides; edited guides stay inert',()=>isolated(async root=>{
 const installed=join(root,'old'),stage=join(root,'stage');for(const p of [installed,stage]){await mkdir(join(p,'identity'),{recursive:true});await mkdir(join(p,'tools'),{recursive:true});}
 await cp(join(product,'mods'),join(stage,'mods'),{recursive:true});
 const migration=JSON.parse(await readFile(join(product,'app/remaining-mods-migration.json'),'utf8'));
 for(const paths of Object.values(migration.tools) as string[][])for(const name of paths){const p=join(installed,name);await mkdir(resolve(p,'..'),{recursive:true});await writeFile(p,'old shipped code');}
 for(const [name,guide]of Object.entries(migration.guides) as [string,any][]){const p=join(installed,name);await mkdir(resolve(p,'..'),{recursive:true});const original=await readFile(join(product,'development/fixtures/legacy-guides',name),'utf8');assert.equal(createHash('sha256').update(original).digest('hex'),guide.sha256,name);await writeFile(p,name.includes('personal-onboarding')?'Owner edited onboarding\n':original);}
 await writeFile(join(installed,'tools/a2a/owner-notes.md'),'keep me');await preserveInstallation(installed,stage);
 for(const paths of Object.values(migration.tools) as string[][])for(const name of paths)assert.equal(existsSync(join(stage,name)),false,name);
 for(const name of Object.keys(migration.guides))assert.equal(existsSync(join(stage,name)),false,name);
 assert.equal(await readFile(join(stage,'skills/personal-onboarding/SKILL.pre-mod.md'),'utf8'),'Owner edited onboarding\n');assert.equal(await readFile(join(stage,'tools/a2a/owner-notes.md'),'utf8'),'keep me');await preserveInstallation(installed,stage);
}));
