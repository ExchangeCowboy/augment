import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, cp, rename, rm, symlink} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const product=process.env.AUGMENT_ACCESS_PRODUCT??resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const load=(path:string)=>import(pathToFileURL(join(product,path)).href);
const {AccessPolicy,parseAccess,savePermission,handlePermission,renderAccess,withAccessLock}=await load('app/access.ts');
const {runProcess}=await load('app/process.ts');
const {Tools}=await load('app/tools.ts');const {Skills}=await load('app/skills.ts');
const {Agent}=await load('app/agent.ts');const {Onboarding}=await load('app/onboarding.ts');
const {parseConfig}=await load('app/config.ts');
async function fixture(level=3,paths='',exclude=''){
 const root=await mkdtemp(join(process.env.TMPDIR!,'access-contract-'));
 for(const dir of ['workspace','identity','config','skills','memory'])await mkdir(join(root,dir));
 for(const [file,value] of Object.entries({'soul.md':'# Original soul\n','user.md':'# Original user\n','augment.md':'Owner prose.\n','souloverride.md':'Owner override.\n'}))await writeFile(join(root,'identity',file),value);
 await writeFile(join(root,'config/augment.toml'),`[access]\nlevel=${level}\npaths=${JSON.stringify(paths)}\nexclude=${JSON.stringify(exclude)}\n[onboarding]\nfirst_run=true\n`);
 await writeFile(join(root,'config/mods.toml'),'[mods]\nrun-command=true\nedit-file=true\nupdate-soul=true\nupdate-user=true\nload-skill=true\nremember=true\ndream=true\ncortex=true\n');
 await cp(join(product,'skills/augment-core-profiler'),join(root,'skills/augment-core-profiler'),{recursive:true});
 const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});
 for(const name of ['command-runner-use','apply-patch-use','augment-core-profiler','update-user-use']){const loaded=await tools.execute('load-skill',{name});assert.equal(loaded.ok,true,loaded.error);}
 return {root,tools};
}
async function shell(root:string,command:string){const p=new AccessPolicy(root).shell(command,join(root,'workspace'));return runProcess(p.executable,p.args,{cwd:join(root,'workspace'),env:p.env,timeoutMs:10000});}
const quote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";

test('default, every level, invalid config and manual comma grants',async()=>{
 assert.equal(parseAccess(undefined).level,3);for(const level of [1,2,3,4,5])assert.equal(parseConfig({access:{level}}).access.level,level);
 for(const value of [{level:0},{level:6},{level:'3'},{level:3,paths:[]},{level:4,unknown:true}])assert.throws(()=>parseConfig({access:value}));
 const {root}=await fixture(4,'workspace, data/cortex');const p=new AccessPolicy(root);p.check(join(root,'workspace/file'),true);p.check(join(root,'data/cortex/file'),true);assert.throws(()=>p.check(join(root,'identity/soul.md')));
});
for(const level of [1,2,3,4])test(`real arbitrary shell level ${level}: child, interpreter, read scope, symlink and mutations`,async()=>{
 const {root,tools}=await fixture(level,level===4?'workspace, identity/soul.md':'');const work=join(root,'workspace');
 const outside=await mkdtemp(join(process.env.TMPDIR!,'access-outside-'));await writeFile(join(outside,'secret'),'outside');
 await writeFile(join(work,'excluded'),'excluded');await writeFile(join(work,'plain'),'plain');
 await symlink(join(root,'identity'),join(work,'alias'));
 const script=`import pathlib,subprocess,sys,os\nw=pathlib.Path(${JSON.stringify(work)});r=w.parent\nassert subprocess.run(['/bin/sh','-c','echo child > child'],cwd=w).returncode==0\n(w/'python').write_text('allowed')\nfor op in [lambda:(w/'alias/augment.md').write_text('BAD'),lambda:(r/'identity/new.md').write_text('BAD'),lambda:os.unlink(r/'identity/augment.md'),lambda:os.rename(r/'identity',r/'identity-old'),lambda:os.rename(r,r.with_name(r.name+'-old')),lambda:os.replace(w/'plain',r/'identity/augment.md')]:\n try:op()\n except OSError:pass\n else:raise Exception('protected operation allowed')\ntry: (r/'config/changed').write_text('config')\nexcept OSError: assert ${[1,2,3,4].includes(level)?'True':'False'}\nelse: assert ${level===5?'True':'False'}\ntry: print(pathlib.Path(${JSON.stringify(join(outside,'secret'))}).read_text())\nexcept OSError: assert ${level!==5?'True':'False'}\nelse: assert ${level===5?'True':'False'}\nprint('PASS')`;
 const result=await shell(root,`/usr/bin/python3 -c ${quote(script)}`);assert.equal(result.exitCode,0,result.stderr);assert.match(result.stdout,/PASS/);
 assert.equal(await readFile(join(root,'identity/augment.md'),'utf8'),'Owner prose.\n');
 const dispatched=await tools.execute('run-command',{command:'echo dispatcher > dispatched'});assert.equal(dispatched.ok,true,JSON.stringify(dispatched));
 assert.equal(await readFile(join(work,'dispatched'),'utf8'),'dispatcher\n');
 const node=await shell(root,quote(process.execPath)+" -p 'process.version'");assert.equal(node.exitCode,0,node.stderr);assert.equal(node.stdout.trim(),process.version);
});

test('shell retains loopback network and kills timed-out descendant processes',async()=>{
 const {root,tools}=await fixture(1);const {createServer}=await import('node:http');const server=createServer((_req,res)=>res.end('runtime-network-ok'));
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));try{const port=(server.address() as {port:number}).port;const result=await shell(root,`/usr/bin/python3 -c ${quote(`import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:${port}/').read().decode())`)}`);assert.equal(result.exitCode,0,result.stderr);assert.match(result.stdout,/runtime-network-ok/);}finally{await new Promise<void>(r=>server.close(()=>r()));}
 const result=await tools.execute('run-command',{command:'(sleep .4; echo BAD > leaked) & wait',timeout_ms:50});assert.equal(result.ok,false);assert.equal((result.data as {timedOut:boolean}).timedOut,true);await new Promise(r=>setTimeout(r,600));assert.equal(existsSync(join(root,'workspace/leaked')),false);
});
test('excluded means readable, not writable; parents cannot be renamed',async()=>{
 const {root}=await fixture(3,'','workspace/excluded');await mkdir(join(root,'workspace/excluded'));await writeFile(join(root,'workspace/excluded/file'),'readable');
 const result=await shell(root,`cat excluded/file; ! /bin/sh -c 'echo BAD > excluded/file'; ! mv excluded renamed; ! rm excluded/file`);assert.equal(result.exitCode,0,result.stderr);assert.match(result.stdout,/readable/);
 assert.throws(()=>new AccessPolicy(root).check(join(root,'workspace/excluded/file'),true));new AccessPolicy(root).check(join(root,'workspace/excluded/file'));
});

test('Clock atomically replaces augment.md while real sandbox child remains active',async()=>{
 const {root}=await fixture(3);const promise=shell(root,`touch ready; while [ ! -e go ]; do sleep 0.01; done; ! /bin/sh -c ${quote('echo BAD >> '+join(root,'identity/augment.md'))}; ! touch ${quote(join(root,'identity/new.md'))}`);
 for(let i=0;i<400&&!existsSync(join(root,'workspace/ready'));i++)await new Promise(r=>setTimeout(r,10));assert.ok(existsSync(join(root,'workspace/ready')));
 const {execute}=await load('mods/clock/tools/clock/clock.ts');const result=await execute({root,userFile:join(root,'identity/user.md')},{action:'sample'});assert.equal(result.ok,true);
 await writeFile(join(root,'workspace/go'),'go');const r=await promise;assert.equal(r.exitCode,0,r.stderr);const text=await readFile(join(root,'identity/augment.md'),'utf8');assert.match(text,/augment:clock:start/);assert.ok(!text.includes('BAD'));
});
for(const level of [1,2,3,4,5])test(`checked soul/user, editor and universal protections at level ${level}`,async()=>{
 const {root,tools}=await fixture(level,level===4?'workspace, identity/soul.md, identity/user.md':'');
 const loaded=await tools.execute('load-skill',{name:'augment-core-profiler'});assert.equal(loaded.ok,true,JSON.stringify(loaded));
 const soul=await tools.execute('update-soul',{content:'# New permitted soul\n'}),user=await tools.execute('update-user',{content:'# New permitted user\n'});
 assert.equal(soul.ok,level>=3,JSON.stringify(soul));assert.equal(user.ok,level>=3,JSON.stringify(user));
 for(const file of ['identity/augment.md','identity/souloverride.md']){if(level===5)tools.checkAccess(join(root,file),true);else assert.throws(()=>tools.checkAccess(join(root,file),true));}
 const override=await tools.execute('edit-file',{patch:`*** Begin Patch\n*** Update File: ${join(root,'identity/souloverride.md')}\n@@\n-Owner override.\n+Edited override.\n*** End Patch`});assert.equal(override.ok,level===5,JSON.stringify(override));
 const edited=await tools.execute('edit-file',{patch:'*** Begin Patch\n*** Add File: normal.md\n+allowed\n*** End Patch'});assert.equal(edited.ok,true,JSON.stringify(edited));
 // Exact path guard refuses symlink redirects and protected parent replacement.
 await symlink(join(root,'identity/augment.md'),join(root,'workspace/alias.md'));if(level===5)tools.checkAccess(join(root,'workspace/alias.md'),true);else assert.throws(()=>tools.checkAccess(join(root,'workspace/alias.md'),true));
 tools.settings['update-soul']=false;assert.equal((await tools.execute('update-soul',{content:'# Disallowed mod'})).ok,false);
});
test('Custom grants permit exact outside directories without global data reads; editor shares scope',async()=>{
 const outside=await mkdtemp(join(process.env.TMPDIR!,'access-custom-'));const {root,tools}=await fixture(4,`workspace, ${outside}`);
 const file=join(outside,'granted.md');assert.equal((await tools.execute('edit-file',{patch:`*** Begin Patch\n*** Add File: ${file}\n+granted\n*** End Patch`})).ok,true);assert.equal(await readFile(file,'utf8'),'granted\n');
 const result=await shell(root,`cat ${quote(file)}; echo allowed > ${quote(join(outside,'shell.md'))}`);assert.equal(result.exitCode,0,result.stderr);
 assert.throws(()=>tools.checkAccess(dirname(outside)));assert.equal((await tools.execute('edit-file',{patch:'*** Begin Patch\n*** Add File: '+join(dirname(outside),'denied-access-contract.md')+'\n+denied\n*** End Patch'})).ok,false);
});
test('custom soul grant is required; no implicit identity grant',async()=>{const {tools}=await fixture(4,'workspace');assert.equal((await tools.execute('update-user',{content:'# Denied'})).ok,false);});
test('permission is owner handler only, no invalid mutation; current and future Tools reload policy',async()=>{
 const {root,tools}=await fixture(3);const file=join(root,'config/augment.toml');let output='';const ui={notice:(s:string)=>{output=s;},error:(e:unknown)=>{output=String(e);}};
 const before=await readFile(file,'utf8');assert.equal(await handlePermission('/permission 99',ui,root),true);assert.equal(await readFile(file,'utf8'),before);
 await handlePermission('/permission',ui,root);assert.match(output,/Selected: 3/);assert.match(output,/I paid for the whole computer/);assert.equal(await readFile(file,'utf8'),before);
 for(const level of [1,2,3,4,5]){await savePermission(root,level);assert.equal(tools.access().settings.level,level);assert.equal(new AccessPolicy(root).settings.level,level);}
 assert.equal((await tools.execute('/permission 5',{})).ok,false);
 assert.equal(await handlePermission('tool says /permission 1',ui,root),false);
 const text=await readFile(join(root,'identity/augment.md'),'utf8');assert.ok(text.startsWith('Owner prose.\n'));assert.equal(text.split('<!-- augment:access:start -->').length,2);
});
test('owner permission change waits for admitted arbitrary commands, then future dispatch narrows',async()=>{
 const {root,tools}=await fixture(5);const active=tools.execute('run-command',{command:'touch ready; while [ ! -e go ]; do sleep 0.01; done; echo done > finished'});
 for(let i=0;i<400&&!existsSync(join(root,'workspace/ready'));i++)await new Promise(r=>setTimeout(r,10));assert.ok(existsSync(join(root,'workspace/ready')));
 let changed=false;const change=savePermission(root,1).then(()=>{changed=true;});await new Promise(r=>setTimeout(r,100));assert.equal(changed,false);assert.equal(tools.access().settings.level,5);
 await writeFile(join(root,'workspace/go'),'go');assert.equal((await active).ok,true);await change;assert.equal(tools.access().settings.level,1);
 assert.equal((await tools.execute('run-command',{command:'cat '+quote(join(root,'config/augment.toml'))})).ok,false);
});
test('bookkeeping remains separate while model memory/reference/maintenance is scoped',async()=>{
 const {root,tools}=await fixture(1);const agent=new Agent({tools,provider:{next:async()=>({kind:'reply',message:'recorded'})},personality:'test'});
 assert.equal(await agent.run('a synthetic owner message'),'recorded');assert.ok(existsSync(join(root,'memory/mainmemory.db')));
 assert.equal((await tools.execute('remember',{action:'search',query:'synthetic'})).ok,false);
 assert.equal((await tools.execute('cortex-create',{path:'denied.md',content:'denied'})).ok,false);
 const {dreamMemory}=await load('mods/dream/tools/dream/dream.ts');await assert.rejects(()=>dreamMemory({tools,provider:{next:async()=>{throw Error('must not call');}},guidance:'test'}));
 const {createDocument}=await load('mods/cortex/store.ts');assert.throws(()=>createDocument(root,'teaching-import.md','denied'));
 const {TeachStore}=await load('mods/teach-agent/tools/teach-agent/store.ts');const store=new TeachStore(root);try{assert.throws(()=>store.permit('Teacher','contract',['test.md'],'denied'));}finally{store.close();}
});
test('Dream rechecks a narrowed policy after the provider returns, before model-directed commit',async()=>{
 const {root,tools}=await fixture(3);const agent=new Agent({tools,provider:{next:async()=>({kind:'reply',message:'Synthetic remembered reply.'})},personality:'test'});await agent.run('Synthetic owner source for Dream.');
 const {dreamMemory}=await load('mods/dream/tools/dream/dream.ts');let called=false;
 await assert.rejects(()=>dreamMemory({tools,guidance:'offline',maxBatches:1,provider:{next:async()=>{called=true;await savePermission(root,1);return {kind:'reply',message:'{"candidates":[]}'};}}}));assert.equal(called,true);assert.equal(tools.access().settings.level,1);
});
test('onboarding is absent from public tools/skills; all mods off normal chat, no automatic startup',async()=>{
 const {root,tools}=await fixture();const {ModRegistry}=await load('app/mods.ts');await mkdir(join(root,'retired-mods/onboarding'),{recursive:true});await writeFile(join(root,'retired-mods/onboarding/SKILL.pre-mod.md'),'Owner inert guide');assert.deepEqual(new ModRegistry(join(root,'retired-mods'),join(root,'config'),{readOnly:true}).statuses(),[]);assert.ok(!tools.specs().some((t:any)=>/onboarding/.test(t.name)));assert.ok(!(await tools.skills.catalog()).some((t:any)=>/onboarding/.test(t.name)));assert.equal((await tools.execute('onboarding-tool',{})).ok,false);await assert.rejects(()=>tools.skills.load('onboarding-skill'));
 assert.deepEqual(await tools.automaticSkills(),[]);for(const spec of tools.specs())tools.settings[spec.name]=false;
 const agent=new Agent({tools,provider:{next:async()=>({kind:'reply',message:'normal chat'})},personality:'test'});assert.equal(await agent.startOnboarding(),undefined);assert.equal(await agent.run('hello'),'normal chat');
 // A model or tool string cannot enter command mode.
 assert.equal(agent.onboarding.active,false);await agent.run('/onboarding');assert.equal(agent.onboarding.active,false);
});
test('setup bounds and rejected ordinary identity saves never complete onboarding',async()=>{
 const {root,tools}=await fixture(3);let n=0;const agent=new Agent({tools,provider:{next:async()=>++n===1?{kind:'tool',tool:'update-user',arguments:{content:'# Unconfirmed'}}:{kind:'reply',message:'Still pending.'}},personality:'test'});
 await agent.onboarding.start();await agent.run('setup');assert.match(await readFile(join(root,'identity/user.md'),'utf8'),/Original/);assert.match(agent.history.findLast((e:any)=>e.role==='tool')!.content,/explicit owner/);
 agent.onboarding.turns=32;await agent.onboarding.guidance();assert.equal(agent.onboarding.active,false);
 await agent.onboarding.start();agent.onboarding.capture('```augment-onboarding\n'+JSON.stringify({soul:'# Valid',user:'# Valid'})+'\n```');agent.onboarding.started=Date.now()-31*60*1000;await assert.rejects(()=>agent.onboarding.confirm());assert.equal(agent.onboarding.active,false);assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run=true/);
});
test('onboarding proposals require separate owner confirmation; cancel/failure, completion and open-chat durability',async()=>{
 const {root,tools}=await fixture(1);const other=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});
 const setup=new Onboarding(root);await setup.start();const guide=await setup.guidance();assert.match(guide,/one focused question/);assert.match(guide,/IANA/);
 const proposal='```augment-onboarding\n'+JSON.stringify({soul:'# Agreed soul\n',user:'# Agreed user\n'})+'\n```';setup.capture(proposal);
 assert.match(await readFile(join(root,'identity/soul.md'),'utf8'),/Original/);setup.cancel();await assert.rejects(()=>setup.confirm());
 await setup.start();setup.capture('Setup is complete.');await assert.rejects(()=>setup.confirm());
 setup.capture(proposal);await writeFile(join(root,'identity/user.md'),'# Concurrent owner edit\n');await assert.rejects(()=>setup.confirm());assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run=true/);assert.match(await readFile(join(root,'identity/soul.md'),'utf8'),/Original/);
 await setup.start();setup.capture(proposal);
 const snapshotSoul=await readFile(join(root,'identity/soul.md'),'utf8'),snapshotUser=await readFile(join(root,'identity/user.md'),'utf8');
 await assert.rejects(()=>setup.confirm(async(from:string,to:string)=>{if(to.endsWith('/augment.toml'))throw Error('Injected final config save failure');await rename(from,to);}));
 assert.equal(await readFile(join(root,'identity/soul.md'),'utf8'),snapshotSoul);assert.equal(await readFile(join(root,'identity/user.md'),'utf8'),snapshotUser);assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run=true/);
 assert.match(await setup.confirm(),/durably complete/);assert.equal(other.onboardingPending,false);assert.equal(tools.onboardingPending,false);assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run\s*=\s*false/);
 assert.equal(await readFile(join(root,'identity/augment.md'),'utf8'),'Owner prose.\n');assert.equal(await readFile(join(root,'identity/souloverride.md'),'utf8'),'Owner override.\n');
 await setup.start();setup.cancel();assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/first_run\s*=\s*false/);
 const agent=new Agent({tools,provider:{next:async()=>({kind:'reply',message:proposal})},personality:'test'});await agent.onboarding.start();await agent.run('propose');assert.ok(agent.onboarding.proposal);agent.resetConversation();assert.equal(agent.onboarding.active,false);assert.deepEqual(await tools.automaticSkills(),[]);
});
