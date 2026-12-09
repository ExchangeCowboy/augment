import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp,symlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {Agent} from '../../app/agent.ts';
import {initializeData} from '../../app/paths.ts';
import {spawnSync} from 'node:child_process';
import {parseConfig} from '../../app/config.ts';
import {stringify} from 'smol-toml';
const product=resolve(import.meta.dirname,'../..');
async function fixture(){const base=await mkdtemp(join(tmpdir(),'managed-command-')),root=join(base,'product');const home=join(base,'home');await mkdir(home);const previousHome=process.env.HOME;process.env.HOME=home;for(const dir of ['app','config','identity','mods','tools','skills'])await cp(join(product,dir),join(root,dir),{recursive:true,filter:p=>!/(?:node_modules|__pycache__)/.test(p)});await symlink(join(product,'node_modules'),join(root,'node_modules'));await initializeData(root,root);const {Tools:NativeTools}=await import(pathToFileURL(join(root,'app/tools.ts')).href);const {closeManagedProcesses}=await import(pathToFileURL(join(root,'app/managed-process.ts')).href);await writeFile(join(root,'config/mods.toml'),'[mods]\nrun-command=true\nremember=false\ndiagnostics=false\nvault=false\ncortex=false\ndream=false\nclock=false\nweb=false\nload-skill=false\nskill-management=false\nedit-file=false\nupdate-user=false\nupdate-soul=false\n');await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\n[skill_learning]\nforeground=false\nbackground=false\n');return {root,tools:new NativeTools({skills:new Skills(join(root,'skills'),''),cwd:join(root,'workspace')}),async cleanup(){await closeManagedProcesses(root);if(previousHome===undefined)delete process.env.HOME;else process.env.HOME=previousHome;await rm(base,{recursive:true,force:true});}};}
async function until(tools:Tools,id:string){for(let i=0;i<600;i++){const r=await tools.execute('run-command',{operation:'status',job_id:id});assert.equal(r.ok,true,r.error);if(!['queued','running'].includes((r.data as any).state))return r.data as any;await new Promise(r=>setTimeout(r,10));}throw Error('Managed process did not finish');}
test('actual Run Command starts tracked native CLI backup, allows another Agent turn and reports verified completion',async()=>{
 const f=await fixture();try{
  assert.equal(f.tools.specs().some((s:{name:string})=>s.name==='backup'),false);
  // Enough real source data to observe an active job, not a fabricated worker.
  await writeFile(join(f.root,'workspace/payload'),Buffer.alloc(16*1024*1024,65));
  let n=0;const events:any[]=[];const agent=new Agent({tools:f.tools,personality:'Offline fixture',onEvent:e=>events.push(e),provider:{async next(input){
   if(++n===1)return {kind:'tool',tool:'run-command',arguments:{command:'augment backup',background:true,timeout_ms:30000}};
   if(n===2){const receipt=JSON.parse(input.history.find(e=>e.role==='tool')!.content);assert.equal(receipt.data.state,'queued');const queued=await f.tools.execute('run-command',{operation:'status',job_id:receipt.data.id});assert.equal((queued.data as any).pid,undefined,'backup launched inside the Agent execution window');}
   return {kind:'reply',message:'Conversation remains responsive.'};
  }}});
  assert.equal(await agent.run('Back up the synthetic root'),'Conversation remains responsive.');
  const receipt=JSON.parse(agent.history.find(e=>e.role==='tool')!.content);assert.equal(receipt.ok,true,receipt.error);const id=receipt.data.id;assert.match(id,/^[a-f0-9-]{36}$/);assert.equal(receipt.data.state,'queued');
  const working=await f.tools.execute('run-command',{operation:'status',job_id:id});assert.ok(['queued','running'].includes((working.data as any).state));
  assert.equal(await agent.run('Continue talking without replaying backup'),'Conversation remains responsive.');
  const done=await until(f.tools,id);assert.equal(done.state,'succeeded',JSON.stringify(done));assert.equal(done.result.exitCode,0);assert.match(done.result.stderr,/verif/i);
  const path=done.result.stdout.trim().split('\n').findLast((s:string)=>s.startsWith('/'));
  assert.ok(path);const manifest=JSON.parse(await readFile(join(path,'.augment-backup-manifest.json'),'utf8'));assert.equal(manifest.format,'augment-whole-installation');assert.ok(manifest.entries.some((e:any)=>e.path==='workspace/payload'));
  const validate=spawnSync('/usr/bin/python3',['-c','import sys;from pathlib import Path;sys.path.insert(0,sys.argv[1]);from backup import validate;validate(Path(sys.argv[2]));print("readable verified backup")',join(product,'app'),path],{encoding:'utf8'});assert.equal(validate.status,0,validate.stderr);
  assert.ok(events.some(e=>e.type==='process_status'&&e.id===id&&e.state==='succeeded'));
 }finally{await (await import('../../app/managed-process.ts')).closeManagedProcesses(f.root);await f.cleanup();}
});
test('native WebUI keeps job progress and terminal result visible after a turn, across another turn and restart',async()=>{
 const f=await fixture();let server:any;let launches=0;
 try{
  const config=parseConfig({webui:true,access:{level:5},onboarding:{first_run:false},skill_learning:{foreground:false,background:false}});
  await writeFile(join(f.root,'config/augment.toml'),stringify(config as any));await writeFile(join(f.root,'config/webui.toml'),'bind="127.0.0.1"\n');
  await writeFile(join(f.root,'workspace/large-payload'),Buffer.alloc(128*1024*1024,66));
  const {startWebUI}=await import(pathToFileURL(join(f.root,'app/webui/server.ts')).href);
  const providerFactory=()=>({async next(input:any){const message=input.history.findLast((e:any)=>e.role==='user')?.content;if(message==='backup fixture'&&!input.history.some((e:any)=>e.role==='tool')){launches++;return {kind:'tool',tool:'run-command',arguments:{command:'augment backup',timeout_ms:30000}};}return {kind:'reply',message:'Offline browser conversation remains responsive.'};}});
  async function start(){server=await startWebUI({root:f.root,dataRoot:f.root,config,port:0,providerFactory});const password=(await readFile(join(f.root,'config/webui-auth/initial-password'),'utf8')).trim();const login=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});assert.equal(login.status,200);return login.headers.get('set-cookie')!.split(';')[0];}
  let cookie=await start();const get=async(path:string)=>{const response=await fetch(server.url+path,{headers:{Cookie:cookie}});assert.equal(response.status,200);return response.json();};
  const post=async(path:string,value:any)=>fetch(server.url+path,{method:'POST',headers:{Cookie:cookie,Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify(value)});
  const session=await (await post('/api/sessions',{title:'Managed native backup'})).json();const other=await (await post('/api/sessions',{title:'Independent'})).json();
  assert.equal((await post(`/api/sessions/${session.id}/turn`,{message:'backup fixture'})).status,202);
  let view:any,observed=false;
  for(let i=0;i<1000;i++){view=await get(`/api/sessions/${session.id}`);const row=view.activity.find((r:any)=>r.id.startsWith('process:'));if(!view.busy&&row?.status==='requested'&&row.output.includes('snapshot captured')){observed=true;break;}if(row?.status==='failed')assert.fail(row.output);if(row?.status==='completed')break;await new Promise(r=>setTimeout(r,10));}
  assert.equal(observed,true,'did not observe real immutable-stage verification while chat was idle');
  assert.equal((await get(`/api/sessions/${other.id}`)).activity.some((r:any)=>r.id.startsWith('process:')),false,'cross-conversation job output leaked');
  assert.equal((await post(`/api/sessions/${session.id}/turn`,{message:'still talking'})).status,202);
  let finished:any;
  for(let i=0;i<1000;i++){view=await get(`/api/sessions/${session.id}`);const row=view.activity.find((r:any)=>r.id.startsWith('process:'));if(!view.busy&&view.completed===2&&row?.status==='completed'){finished=row;break;}if(row?.status==='failed')assert.fail(row.output);await new Promise(r=>setTimeout(r,10));}
  assert.ok(finished,'conversation or backup did not finish');assert.match(finished.output,/succeeded/);assert.equal(launches,1);
  await server.close();cookie=await start();const restored=await get(`/api/sessions/${session.id}`);assert.ok(restored.activity.some((r:any)=>r.id===finished.id&&r.status==='completed'));assert.equal(launches,1,'restart replayed the backup');
 }finally{await server?.close();await f.cleanup();}
});

test('disabled Run Command cannot launch agent backup, while direct owner CLI remains available',async()=>{
 const f=await fixture();try{
  await f.tools.mods.setEnabled('run-command',false);
  const NativeTools=f.tools.constructor;const disabled=new NativeTools({skills:new Skills(join(f.root,'skills'),''),cwd:join(f.root,'workspace')});
  assert.equal(disabled.specs().some((s:any)=>s.name==='run-command'||s.name==='backup'),false);
  assert.equal((await disabled.execute('run-command',{command:'augment backup'})).ok,false);
  await writeFile(join(f.root,'config/augment.toml'),'[access]\nlevel=1\n');
  const direct=spawnSync(process.execPath,[join(f.root,'app/cli.ts'),'backup'],{cwd:f.root,env:{HOME:process.env.HOME,PATH:'/usr/bin:/bin',PYTHONDONTWRITEBYTECODE:'1',AUGMENT_DATA_DIR:f.root},encoding:'utf8',timeout:30000});
  assert.equal(direct.status,0,direct.stderr);assert.match(direct.stdout,/backed up/);
 }finally{await f.cleanup();}
});

test('managed failures, timeout, cancellation, unknown restart receipt and permission denial never claim success or relaunch',async()=>{
 const f=await fixture();try{
  for(const [command,timeout,state] of [['exit 7',1000,'failed'],['sleep 30',50,'timed_out']] as const){const launch=await f.tools.execute('run-command',{command,background:true,timeout_ms:timeout});assert.equal(launch.ok,true,launch.error);assert.equal((await until(f.tools,(launch.data as any).id)).state,state);}
  const launch=await f.tools.execute('run-command',{command:'sleep 30',background:true});assert.equal(launch.ok,true);const id=(launch.data as any).id;assert.equal((await f.tools.execute('run-command',{operation:'cancel',job_id:id})).ok,true);assert.equal((await until(f.tools,id)).state,'cancelled');
  const missing='00000000-0000-4000-8000-000000000000';await writeFile(join(f.root,'app/temp/command-jobs',missing+'.json'),JSON.stringify({id:missing,session:f.tools.sessionId,state:'running',pid:999999999,startedAt:new Date().toISOString()}));const unknown=await f.tools.execute('run-command',{operation:'status',job_id:missing});assert.equal((unknown.data as any).state,'unknown');assert.match(JSON.stringify(unknown),/inspect|replay/i);
  await writeFile(join(f.root,'config/augment.toml'),'[access]\nlevel=1\n');assert.equal((await f.tools.execute('run-command',{command:'augment backup',background:true})).ok,false);
 }finally{await (await import('../../app/managed-process.ts')).closeManagedProcesses(f.root);await f.cleanup();}
});
