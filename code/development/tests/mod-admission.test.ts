import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {spawnSync} from 'node:child_process';
import {initializeData} from '../../app/paths.ts';
import {ModRegistry} from '../../app/mods.ts';
import {parseConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {SessionGate} from '../../app/a2a-session-gate.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
const root=join(import.meta.dirname,'../..');
const config=parseConfig({webui:true,onboarding:{first_run:false},tools:{clock:false,a2a:false,cortex:false,}});
async function fixture(count=0){
 const base=await mkdtemp(join(tmpdir(),'mod-admission-')),dataRoot=join(base,'data'),modsRoot=join(base,'mods');await initializeData(root,dataRoot);await mkdir(join(modsRoot,'probe'),{recursive:true});
 await writeFile(join(dataRoot,'config/webui.toml'),'bind = "127.0.0.1"\n');
 await writeFile(join(modsRoot,'probe/mod.toml'),'Id="probe"\nFriendlyName="Probe"\nFriendlyDescription="Admission regression"\nAugmentVersion="1.0"\n');
 await writeFile(join(modsRoot,'probe/mod.ts'),`import {appendFile,readFile,writeFile,unlink} from 'node:fs/promises';import {join} from 'node:path';let busy=false;export async function onLaunch(t){await appendFile(join(t.root,'memory/probe-launches'),'launch\\n');await writeFile(join(t.root,'identity/augment.md'),'admitted');try{await readFile(join(t.root,'memory/fail-launch'));throw Error('launch failed');}catch(e){if(e.code!=='ENOENT')throw e;}}export async function onNewSession(t){if(busy)throw Error('overlapping hooks');busy=true;try{await new Promise(r=>setTimeout(r,60));try{await unlink(join(t.root,'memory/fail-new'));throw Error('new failed');}catch(e){if(e.code!=='ENOENT')throw e;}await appendFile(join(t.root,'memory/probe-new'),'new\\n');}finally{busy=false;}}`);
 await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nprobe=true\n');const dir=join(dataRoot,'memory/webui');await mkdir(dir,{recursive:true});for(let i=0;i<count;i++){const id='web-'+randomUUID();await writeFile(join(dir,id+'.json'),JSON.stringify({id,title:'Synthetic',created:new Date().toISOString(),updated:new Date().toISOString(),busy:false,error:null}));}
 const mods=()=>new ModRegistry(modsRoot,join(dataRoot,'config'));const start=(port=0,registry=mods())=>startWebUI({root,dataRoot,config,port,mods:registry});
 return {base,dataRoot,dir,mods,start,clean:()=>rm(base,{recursive:true,force:true})};
}
async function client(web:Awaited<ReturnType<typeof startWebUI>>){const password=(await readFile(web.passwordFile,'utf8')).trim();const login=await fetch(web.url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:web.url},body:JSON.stringify({password})});assert.equal(login.status,200);const Cookie=login.headers.get('set-cookie')!.split(';')[0];return {create:()=>fetch(web.url+'/api/sessions',{method:'POST',headers:{'Content-Type':'application/json',Origin:web.url,Cookie},body:JSON.stringify({title:'Concurrent'})}),count:async()=>{const r=await fetch(web.url+'/api/sessions',{headers:{Cookie}});return (await r.json()).sessions.length;}};}
test('rejected duplicate, bind, lease and recovery startup never execute hooks or mutate identity',async()=>{
 const f=await fixture();let web;const blocker=createServer();let gate:SessionGate|undefined;
 try{web=await f.start();const before=await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8');const identity=await readFile(join(f.dataRoot,'identity/augment.md'));await assert.rejects(f.start(),/locked/);assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),before);assert.deepEqual(await readFile(join(f.dataRoot,'identity/augment.md')),identity);await web.close();web=undefined;
 await new Promise<void>(resolve=>blocker.listen(0,'127.0.0.1',resolve));await assert.rejects(f.start((blocker.address() as {port:number}).port),/EADDRINUSE/);assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),before);
 gate=new SessionGate(f.dataRoot);assert.equal(gate.claimWorker(),true);await assert.rejects(f.start(),/Inbound work/);assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),before);assert.equal(gate.claimWorker(),false);gate.releaseWorker();gate.close();gate=undefined;
 const bad=join(f.dir,'web-'+randomUUID()+'.json');await writeFile(bad,'{}');await assert.rejects(f.start(),/Invalid web session/);assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),before);assert.deepEqual(await readFile(join(f.dataRoot,'identity/augment.md')),identity);await rm(bad);web=await f.start();
 }finally{await web?.close();if(gate){gate.releaseWorker();gate.close();}if(blocker.listening)await new Promise<void>(resolve=>blocker.close(()=>resolve()));await f.clean();}
});
test('255 sessions plus concurrent creates stays at 256, failed hook rolls back capacity and restart works',async()=>{
 const f=await fixture(255);let web;try{web=await f.start();let c=await client(web);await writeFile(join(f.dataRoot,'memory/fail-new'),'fail');assert.equal((await c.create()).status,500);assert.equal(await c.count(),255);assert.equal((await readdir(f.dir)).filter(x=>x.endsWith('.json')).length,255);
 const responses=await Promise.all([c.create(),c.create()]);assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);assert.equal(await c.count(),256);assert.equal((await readdir(f.dir)).filter(x=>x.endsWith('.json')).length,256);await web.close();web=await f.start();c=await client(web);assert.equal(await c.count(),256);assert.equal((await c.create()).status,409);
 }finally{await web?.close();await f.clean();}
});
test('concurrent admitted creates serialize shared hook state',async()=>{const f=await fixture();let web;try{web=await f.start();const c=await client(web);const responses=await Promise.all([c.create(),c.create()]);assert.deepEqual(responses.map(r=>r.status),[201,201]);assert.equal(await c.count(),2);}finally{await web?.close();await f.clean();}});
test('launch failure releases listener, writer and owner lease; shared CLI/WebUI launch stays exactly once',async()=>{const f=await fixture();let web;try{await writeFile(join(f.dataRoot,'memory/fail-launch'),'fail');await assert.rejects(f.start(),/launch failed/);await rm(join(f.dataRoot,'memory/fail-launch'));const registry=f.mods();web=await f.start(0,registry);const tools=new Tools({skills:new Skills(join(f.dataRoot,'skills'),join(f.dataRoot,'skills/.revisions')),cwd:join(f.dataRoot,'workspace'),settings:config.tools,mods:registry});await tools.lifecycle('launch');assert.equal((await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8')).split('launch').length-1,2);const gate=new SessionGate(f.dataRoot);await web.close();web=undefined;assert.equal(gate.claimWorker(),true);gate.releaseWorker();gate.close();}finally{await web?.close();await f.clean();}});

function consoleTools(f:Awaited<ReturnType<typeof fixture>>,mods:ModRegistry){return new Tools({skills:new Skills(join(f.dataRoot,'skills'),join(f.dataRoot,'skills/.revisions')),cwd:join(f.dataRoot,'workspace'),settings:config.tools,mods});}
test('concurrent launch consumers wait and retain identical failure without replay',async()=>{
 const f=await fixture();try{
  await writeFile(join(f.base,'mods/probe/mod.ts'),`import {appendFile} from 'node:fs/promises';import {join} from 'node:path';export async function onLaunch(t){await appendFile(join(t.root,'memory/probe-launches'),'attempt');await new Promise(r=>setTimeout(r,100));throw Error('durable failure');}`);
  const tools=consoleTools(f,f.mods());let settled=false;
  const first=tools.lifecycle('launch'),second=tools.lifecycle('launch');second.then(()=>settled=true,()=>settled=true);
  // Attach rejection handlers immediately; observe pending state before the hook settles.
  const outcome=Promise.allSettled([first,second]);await new Promise(r=>setTimeout(r,20));const early=settled;
  const results=await outcome;assert.equal(early,false,'second launch must wait');assert.equal(results[0].status,'rejected');assert.equal(results[1].status,'rejected');
  if(results[0].status==='rejected'&&results[1].status==='rejected'){const error=results[0].reason;assert.strictEqual(error,results[1].reason);await assert.rejects(tools.lifecycle('launch'),e=>e===error);}
  assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),'attempt');
 }finally{await f.clean();}
});
test('failed WebUI launch stays failed for shared console and same-registry retry',async()=>{
 const f=await fixture();let web;try{await writeFile(join(f.dataRoot,'memory/fail-launch'),'fail');const registry=f.mods();await assert.rejects(f.start(0,registry),/launch failed/);
 await assert.rejects(consoleTools(f,registry).lifecycle('launch'),/launch failed/);
 await rm(join(f.dataRoot,'memory/fail-launch'));await assert.rejects(async()=>{web=await f.start(0,registry);},/launch failed/);
 assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),'launch\n');
 web=await f.start();assert.ok(web.url);
 }finally{await web?.close();await f.clean();}
});
test('concurrent console launch joins WebUI success exactly once',async()=>{
 const f=await fixture();let web;try{
  await writeFile(join(f.base,'mods/probe/mod.ts'),`import {appendFile,writeFile,access} from 'node:fs/promises';import {join} from 'node:path';export async function onLaunch(t){await appendFile(join(t.root,'memory/probe-launches'),'launch');await writeFile(join(t.root,'memory/entered'),'');while(true){try{await access(join(t.root,'memory/release'));break;}catch{await new Promise(r=>setTimeout(r,5));}}}`);
  const registry=f.mods(),starting=f.start(0,registry);let entered=false;for(let i=0;i<100;i++){try{await readFile(join(f.dataRoot,'memory/entered'));entered=true;break;}catch{await new Promise(r=>setTimeout(r,10));}}assert.ok(entered);
  let settled=false;const consoleLaunch=consoleTools(f,registry).lifecycle('launch').then(()=>settled=true);
  await new Promise(r=>setTimeout(r,20));const early=settled;await writeFile(join(f.dataRoot,'memory/release'),'');web=await starting;await consoleLaunch;assert.equal(early,false);await consoleTools(f,registry).lifecycle('launch');assert.equal(await readFile(join(f.dataRoot,'memory/probe-launches'),'utf8'),'launch');
 }finally{await web?.close();await f.clean();}
});
for(const webui of [true,false])test(`actual CLI malformed clock blocks console with webui=${webui}`,async()=>{
 const f=await fixture();try{const identity='Synthetic before\n<!-- augment:clock:start -->\nmissing end\n';await writeFile(join(f.dataRoot,'identity/augment.md'),identity);
 await writeFile(join(f.dataRoot,'config/augment.toml'),`webui = ${webui}\n[onboarding]\nfirst_run = false\n[provider]\ntype = "openai-compatible"\nmodel = "offline"\nbase_url = "http://127.0.0.1:1"\n`);
 const probe=join(f.base,'provider-probe.mjs'),calls=join(f.base,'provider-calls');
 await writeFile(probe,`import {registerHooks} from 'node:module';registerHooks({load(url,context,next){if(url.endsWith('/app/providers/index.ts'))return {format:'module',shortCircuit:true,source:${JSON.stringify(`import {appendFileSync} from 'node:fs';export function createProvider(){return {ready(){appendFileSync(${JSON.stringify(calls)},'ready\\n');},async next(){appendFileSync(${JSON.stringify(calls)},'next\\n');return {kind:'reply',message:'unexpected provider work'};}}}`)}};return next(url,context);}});`);
 const child=spawnSync(process.execPath,['--import',probe,join(root,'app/cli.ts')],{cwd:root,env:{...process.env,AUGMENT_DATA_DIR:f.dataRoot},input:'/exit\n',encoding:'utf8',timeout:20000});
 assert.equal(child.status,1,child.stdout+child.stderr);assert.match(child.stdout+child.stderr,/Malformed or duplicate clock block/);assert.doesNotMatch(child.stdout,/YOU/);
 await assert.rejects(readFile(calls),{code:'ENOENT'});
 assert.equal(await readFile(join(f.dataRoot,'identity/augment.md'),'utf8'),identity);assert.deepEqual((await readdir(join(f.dataRoot,'memory/history')).catch(e=>{if(e.code==='ENOENT')return [];throw e;})).filter(n=>n.endsWith('.json')),[]);
 }finally{await f.clean();}
});
