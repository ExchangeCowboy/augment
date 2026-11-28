// Run from an actual extracted/installed product, never the source tree.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=process.cwd(),expected=process.argv[2];
const load=p=>import(pathToFileURL(join(root,p)).href);
const {Tools}=await load('app/tools.ts'),{Skills}=await load('app/skills.ts'),{ModRegistry}=await load('app/mods.ts'),{Agent}=await load('app/agent.ts'),{loadConfig}=await load('app/config.ts');
const ids=['a2a','run-command','edit-file','teach-agent','update-soul','update-user','onboarding'];
const aliases={'run-command':'run_command','edit-file':'apply_patch','teach-agent':'teach','update-soul':'update_soul','update-user':'update_user','onboarding-tool':'complete_onboarding'};
const create=async data=>new Tools({skills:new Skills(join(data,'skills'),join(data,'skills/.revisions')),cwd:join(data,'workspace'),settings:(await loadConfig(join(data,'config/augment.toml'))).tools});
let t=await create(root);
for(const id of ids){const s=t.mods.statuses().find(s=>s.id===id);assert.equal(s.error,null);assert.equal(s.running,expected==='true',id);}
for(const old of Object.values(aliases))assert.equal(t.registry.has(old),false,old);
if(expected!=='fresh')for(const name of ['a2a',...Object.keys(aliases)])assert.equal(t.enabled(name),expected==='true',name);
const migration=JSON.parse(await readFile(join(root,'app/remaining-mods-migration.json'),'utf8'));
for(const paths of Object.values(migration.tools))for(const path of paths)assert.equal(existsSync(join(root,path)),false,path);
for(const [path,guide]of Object.entries(migration.guides)){if(!existsSync(join(root,path)))continue;assert.ok(!path.endsWith('/SKILL.md'),path);assert.notEqual(createHash('sha256').update(await readFile(join(root,path))).digest('hex'),guide.sha256,path);}
for(const path of migration.retiredApp)assert.equal(existsSync(join(root,path)),false,path);
// Explicit acceptance profile uses this exact product's actual modules and app/node_modules.
const data=join(root,'workspace/offline-probe');for(const name of ['config','identity','skills','workspace'])await mkdir(join(data,name),{recursive:true});
await writeFile(join(data,'config/augment.toml'),'[onboarding]\nfirst_run = true\n[provider]\n');
await writeFile(join(data,'identity/soul.md'),'# Soul\nInitial identity.\n');
const mods=new ModRegistry(join(root,'mods'),join(data,'config'));await mods.setChoices(Object.fromEntries(mods.statuses().map(s=>[s.id,[...ids,'load-skill'].includes(s.id)])));
await mkdir(join(data,'skills/augment-core-profiler'));await writeFile(join(data,'skills/augment-core-profiler/SKILL.md'),'---\nname: augment-core-profiler\ndescription: Offline profiler\n---\n\nPreserve agreed character.\n');
t=await create(data);const other=await create(data);
for(const p of ['mods/a2a/dependencies/a2a.ts','mods/a2a/cli.ts','mods/a2a/service.ts','mods/a2a/tools/a2a/server.ts','mods/a2a/tools/a2a/runner.ts','mods/teach-agent/tools/teach-agent/teach.ts'])await load(p);
assert.equal((await t.execute('run-command',{command:'printf installed-run-command'})).data.stdout,'installed-run-command');
assert.equal((await t.execute('edit-file',{patch:'*** Begin Patch\n*** Add File: installed.txt\n+artifact execution\n*** End Patch'})).ok,true);assert.equal(await readFile(join(data,'workspace/installed.txt'),'utf8'),'artifact execution\n');
assert.equal((await t.execute('update-soul',{content:'No profiler yet.'})).ok,false);
assert.equal((await t.execute('a2a',{action:'peers'})).ok,true);assert.equal((await t.execute('a2a',{action:'inbox'})).ok,true);
assert.equal((await t.execute('a2a',{action:'arbitrary'})).ok,false);assert.equal((await t.execute('teach-agent',{action:'permit',peer:'unapproved',id:'blocked',paths:['Lesson.md'],demonstration:'No network.'})).ok,false);
assert.ok((await t.skills.catalog()).some(s=>s.name==='onboarding-skill'));
let step=0;const calls=[];
const agent=new Agent({tools:t,personality:'Offline installed fixture',provider:{next:async input=>{
 const actions=[{kind:'tool',tool:'load-skill',arguments:{name:'augment-core-profiler'}},{kind:'tool',tool:'update-soul',arguments:{content:'# Soul\nAgreed installed identity.'}},{kind:'tool',tool:'update-user',arguments:{content:'# User\nAgreed installed profile.'}},{kind:'tool',tool:'onboarding-tool',arguments:{}}];
 if(step>0)assert.equal(JSON.parse(input.history.at(-1).content).ok,true);
 const action=actions[step++];if(action){calls.push(action.tool);return action;}
 assert.ok(!input.tools.some(s=>s.name==='onboarding-tool'));return {kind:'reply',message:'Setup is complete.'};
}}});
assert.equal(await agent.run('Save agreed data and complete setup'),'Setup is complete.');assert.deepEqual(calls,['load-skill','update-soul','update-user','onboarding-tool']);
for(const ctx of [t,other,await create(data)]){assert.ok(!ctx.specs().some(s=>s.name==='onboarding-tool'));assert.ok(!(await ctx.skills.catalog()).some(s=>s.name==='onboarding-skill'));assert.equal(await new Agent({tools:ctx,personality:'Offline',provider:{next:async()=>({kind:'reply',message:'chat'})}}).startOnboarding(),undefined);await ctx.lifecycle('new');assert.equal(ctx.onboardingPending,false);}
assert.match(await readFile(join(data,'config/augment.toml'),'utf8'),/first_run = false/);
const cli=spawnSync(process.execPath,[join(root,'app/cli.ts'),'serve','--demo'],{env:{...process.env,AUGMENT_DATA_DIR:data},encoding:'utf8',timeout:10000});assert.equal(cli.status,1);assert.match(cli.stderr,/Inbound A2A disabled/);
await t.mods.setEnabled('run-command',false);assert.equal((await t.execute('run-command',{command:'printf still-active'})).ok,true);assert.equal((await (await create(data)).execute('run-command',{command:'printf disabled'})).ok,false);
await t.mods.setChoices(Object.fromEntries(t.mods.statuses().map(s=>[s.id,false])));t=await create(data);assert.equal(t.specs().length,0);assert.equal(await new Agent({tools:t,personality:'Offline',provider:{next:async()=>({kind:'reply',message:'plain chat'})}}).run('hello'),'plain chat');
console.log(JSON.stringify({expected,imports:true,dispatch:true,identitySaves:true,onboardingToolInvoked:calls.includes('onboarding-tool'),completionDurable:true,hiddenAcrossOpenAndFresh:true,restartDisable:true,allOffChat:true}));
