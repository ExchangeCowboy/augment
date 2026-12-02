import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,stat,writeFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn,spawnSync,type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {createConnection} from 'node:net';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {writeFileSync} from 'node:fs';
import {backgroundRequest,backgroundSocket} from '../../app/background.ts';
import {initializeData} from '../../app/paths.ts';
import {configureService} from '../../app/config-command.ts';

const root=resolve('.');
async function seed(data:string){await initializeData(root,data);await writeFile(join(data,'config/mods.toml'),'[mods]\nremember=true\nrun-command=true\nload-skill=true\n');await writeFile(join(data,'config/augment.toml'),'webui=false\n[provider]\ntype="codex"\n[onboarding]\nfirst_run=false\n[skill_learning]\nforeground=false\nbackground=false\n');}
function history(data:string){try{const db=new DatabaseSync(join(data,'memory/mainmemory.db'),{readOnly:true});try{return db.prepare('SELECT content FROM messages ORDER BY rowid').all().map(r=>String(r.content));}finally{db.close();}}catch(e){if(String(e).includes('unable to open'))return [];throw e;}}
const pause=(ms=50)=>new Promise(r=>setTimeout(r,ms));
async function until<T>(fn:()=>Promise<T>,check:(v:T)=>boolean):Promise<T>{for(let n=0;n<200;n++){try{const v=await fn();if(check(v))return v;}catch{}await pause();}throw new Error('Timed out');}
function launch(data:string,demo=true){const trap=join(data,'no-webui.mjs');writeFileSync(trap,`import {registerHooks} from 'node:module';registerHooks({load(url,context,next){if(url.includes('/webui/')||url.endsWith('/webui-lifecycle.ts'))throw new Error('Unexpected WebUI module load');return next(url,context);}});`);const child=spawn(process.execPath,['app/cli.ts','daemon',...(demo?['--demo']:[])],{cwd:root,env:{...process.env,AUGMENT_DATA_DIR:data,NODE_OPTIONS:'--import='+trap},stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);return {child,output:()=>output};}
async function stop(child:ChildProcess){if(child.exitCode!==null)return;const done=once(child,'exit');child.kill('SIGTERM');await Promise.race([done,pause(8000).then(()=>{child.kill('SIGKILL');throw new Error('Shutdown timed out');})]);}

test('actual daemon: idle no child/history; owner-local IPC; real harness/tool task; duplicate refusal; clean restart',async()=>{
 const data=await mkdtemp(join(tmpdir(),'augment-bg-test-'));await seed(data);let runtime=launch(data);
 try{
  const status:any=await until(()=>backgroundRequest(data,{op:'status'}),()=>true);assert.equal(status.webui,false);assert.equal(status.active,false);assert.deepEqual(status.tasks,[]);
  assert.equal((await stat(backgroundSocket(data))).mode&0o777,0o600);
  assert.equal((await stat(join(backgroundSocket(data),'..'))).mode&0o777,0o700);
  await pause(300);assert.deepEqual(history(data),[]);
  assert.equal((await readFile(`/proc/${runtime.child.pid}/task/${runtime.child.pid}/children`,'utf8')).trim(),'');
  const duplicate=spawn(process.execPath,['app/cli.ts','daemon','--demo'],{cwd:root,env:{...process.env,AUGMENT_DATA_DIR:data}});let errors='';duplicate.stderr.on('data',b=>errors+=b);assert.equal((await once(duplicate,'exit'))[0],1);assert.match(errors,/already running or locked/);
  const task:any=await backgroundRequest(data,{op:'submit',message:'Explicit offline background tool work'});
  const result:any=await until(()=>backgroundRequest(data,{op:'task',id:task.id}),(v:any)=>['complete','failed'].includes(v.state));assert.equal(result.state,'complete',result.output);assert.match(result.output,/Augment command runner works/);
  const texts=history(data);assert(texts.some(t=>t.includes('run-command')));
  const idle=createConnection(backgroundSocket(data));await once(idle,'connect');await stop(runtime.child);assert.equal(runtime.child.exitCode,0,runtime.output());idle.destroy();
  await assert.rejects(stat(backgroundSocket(data)),/ENOENT/);
  runtime=launch(data);await until(()=>backgroundRequest(data,{op:'status'}),()=>true);assert.equal((await backgroundRequest(data,{op:'task',id:task.id}) as any).state,'complete');
  const crashed=once(runtime.child,'exit');runtime.child.kill('SIGKILL');await crashed;
  runtime=launch(data);await until(()=>backgroundRequest(data,{op:'status'}),()=>true);assert.equal((await backgroundRequest(data,{op:'task',id:task.id}) as any).state,'complete');await stop(runtime.child);
 }finally{await stop(runtime.child);await rm(data,{recursive:true,force:true});}
});

test('actual daemon shutdown during offline provider work marks uncertainty, releases only task lease, never replays',async()=>{
 const data=await mkdtemp(join(tmpdir(),'augment-bg-stop-'));await seed(data);let calls=0;
 let release:(()=>void)|undefined;
 const server=createServer((req,res)=>{calls++;req.on('error',()=>{});req.resume();req.on('end',()=>{release=()=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({kind:'reply',message:'Durable drained reply.',tool:'',arguments:''})}}]}));};});});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 await writeFile(join(data,'config/augment.toml'),`webui = false\n[provider]\ntype = "openai-compatible"\nmodel = "offline-held"\nbase_url = "http://127.0.0.1:${(server.address() as any).port}/v1"\n[onboarding]\nfirst_run = false\n`);
 let runtime=launch(data,false);
 try{
  await until(()=>backgroundRequest(data,{op:'status'}),()=>true);await pause(200);assert.equal(calls,0);
  const task:any=await backgroundRequest(data,{op:'submit',message:'Explicit held task'});await until(async()=>calls,n=>n>0);
  const queued:any=await backgroundRequest(data,{op:'submit',message:'Do not replay this queued task'});
  runtime.child.kill('SIGTERM');await pause(5500);
  assert.equal(runtime.child.exitCode,null,'shutdown must not use the old five-second force kill');
  assert(release);release();
  await stop(runtime.child);runtime=launch(data,false);await until(()=>backgroundRequest(data,{op:'status'}),()=>true);
  assert.equal((await backgroundRequest(data,{op:'task',id:task.id}) as any).state,'interrupted');await pause(200);assert.equal(calls,1);
  assert.equal((await backgroundRequest(data,{op:'task',id:queued.id}) as any).state,'interrupted');
  assert(history(data).some(text=>text.includes('Durable drained reply.')));
  const db=new DatabaseSync(join(data,'app/temp/a2a-sessions.db'));assert.equal((db.prepare('SELECT count(*) AS n FROM owners').get() as any).n,0);db.close();
 }finally{await stop(runtime.child);server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await rm(data,{recursive:true,force:true});}
});

for(const commissioned of [false,true])test(`${commissioned?'explicit commissioned A2A':'fresh'} config service selects correct native unit with parser and injected manager only`,async()=>{
 const data=await mkdtemp(join(tmpdir(),'augment-bg-unit-'));await seed(data);const xdg=join(data,'xdg'),target=join(xdg,'systemd/user/augment.service');let loaded=false;const calls:string[][]=[];const before=process.env.XDG_CONFIG_HOME;process.env.XDG_CONFIG_HOME=xdg;
 if(commissioned){await writeFile(join(data,'config/mods.toml'),'[mods]\na2a=true\n');await writeFile(join(data,'config/a2a.toml'),'enabled=true\ninbound_enabled=true\nbackchatter_enabled=false\nagent_id="Fixture"\nbind_host="127.0.0.1"\nbind_port=9801\nincoming_policy="queue_while_interactive"\nmax_workers=1\n');}
 try{
  await configureService(root,data,{run:async(exe,args)=>{calls.push([exe,...args]);if(args.includes('daemon-reload'))loaded=true;
   if(exe==='systemd-analyze'&&args.includes('verify')){const result=spawnSync(exe,args,{encoding:'utf8'});assert.equal(result.status,0,result.stderr);return {stdout:result.stdout,status:0};}
   if(args.includes('unit-paths'))return {stdout:join(xdg,'systemd/user')+'\n',status:0};
   if(args.includes('show'))return {stdout:`LoadState=${loaded?'loaded':'not-found'}\nFragmentPath=${loaded?target:''}\nTransient=no\nUnitFileState=\n`,status:0};
   return {stdout:args.includes('show-user')?'Linger=yes\n':'',status:0};
  }});
  const text=await readFile(target,'utf8');assert.match(text,commissioned?/cli.ts" serve/:/cli.ts" daemon/);assert(!text.includes(' webui'));assert(calls.some(c=>c.includes('enable')&&c.includes('--now')));assert(calls.some(c=>c.includes('is-active')));
 }finally{if(before===undefined)delete process.env.XDG_CONFIG_HOME;else process.env.XDG_CONFIG_HOME=before;await rm(data,{recursive:true,force:true});}
});
