import { createServer, createConnection, type Socket } from 'node:net';
import { mkdirSync, lstatSync, chmodSync, unlinkSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { spawn, type ChildProcess } from 'node:child_process';
import { ServiceLock, SessionGate } from './a2a-session-gate.ts';
import {loadConfig,providerConfigured} from './config.ts';

const limit=64*1024;
export function backgroundSocket(data:string):string {
 const name='augment-bg-'+process.getuid!()+'-'+createHash('sha256').update(resolve(data)).digest('hex').slice(0,20);
 const runtime=join('/run/user',String(process.getuid!()));
 let base=tmpdir();try{const stat=lstatSync(runtime);if(stat.isDirectory()&&!stat.isSymbolicLink()&&stat.uid===process.getuid!())base=runtime;}catch{}
 return join(base,name,'control.sock');
}
function privateDirectory(path:string):void {
 mkdirSync(path,{recursive:true,mode:0o700});const stat=lstatSync(path);
 if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid!())throw new Error('Background directory is not owner-local.');
 chmodSync(path,0o700);
}
type Task={id:string;state:string;message:string;output:string;created:string};
/** Owner-local durable dispatch. Only explicit submit requests launch the normal CLI harness.
 * Interrupted turns are never replayed: tools may already have had side effects. */
export async function startBackground(root:string,data:string,options:{demo?:boolean;webui?:()=>boolean}={}):Promise<{close:()=>Promise<void>;socket:string}> {
 const directory=join(data,'app/temp/background');privateDirectory(directory);
 const lock=new ServiceLock(data,'background-lock.db');
 let db:DatabaseSync|undefined,child:ChildProcess|undefined,stopping=false,closing:Promise<void>|undefined;
 let ownedSocket=false,active:Promise<void>|undefined;
 const sockets=new Set<Socket>();const socket=backgroundSocket(data);
 const server=createServer();
 const pump=()=>{
  if(stopping||active)return;
  const task=db!.prepare("SELECT * FROM tasks WHERE state='queued' ORDER BY rowid LIMIT 1").get() as Task|undefined;
  if(!task)return;
  db!.prepare("UPDATE tasks SET state='running' WHERE id=?").run(task.id);
  active=(async()=>{
   let output='';let error='';
   try {
    if(!options.demo&&!providerConfigured((await loadConfig(join(data,'config/augment.toml'))).provider))throw new Error('No provider configured. Run augment config before submitting work.');
    if(stopping)throw new Error('Runtime stopping before task launch.');
    child=spawn(process.execPath,[join(root,'app/cli.ts'),'chat',...(options.demo?['--demo']:[]),'--prompt',task.message,'--session','background-'+task.id],{env:{...process.env,AUGMENT_DATA_DIR:data,AUGMENT_BACKGROUND_TASK_ID:task.id},stdio:['ignore','pipe','pipe'],detached:true});
    const append=(bytes:Buffer)=>{if(Buffer.byteLength(output)<256*1024)output+=bytes.toString().slice(0,256*1024-output.length);};
    child.stdout!.on('data',append);child.stderr!.on('data',append);
    const code=await new Promise<number|null>(resolve=>{child!.once('error',e=>{error=e.message;});child!.once('close',resolve);});
    db!.prepare('UPDATE tasks SET state=?,output=? WHERE id=?').run(stopping?'interrupted':code===0?'complete':'failed',output+error,task.id);
   } catch(e){db!.prepare('UPDATE tasks SET state=?,output=? WHERE id=?').run(stopping?'interrupted':'failed',e instanceof Error?e.message:String(e),task.id);}
   finally {child=undefined;const gate=new SessionGate(data);try{gate.leaveOwner(task.id);}finally{gate.close();}}
  })().finally(()=>{active=undefined;if(!stopping)setImmediate(pump);});
 };
 const close=():Promise<void>=>closing??=(async()=>{
  stopping=true;
  db?.exec("UPDATE tasks SET state='interrupted' WHERE state='queued';");
  const closed=new Promise<void>(resolve=>{if(server.listening)server.close(()=>resolve());else resolve();});
  for(const client of sockets)client.destroy();
  // Let the normal CLI drain and persist its current turn. Never force-kill
  // a tool/provider process: the updater has its own bounded safe refusal.
  if(child?.pid){try{child.kill('SIGTERM');}catch{}}
  try {
   await active;await closed;
   if(ownedSocket){try{unlinkSync(socket);rmdirSync(join(socket,'..'));}catch(e){if(!['ENOENT','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code??''))throw e;}}
  }finally{try{db?.close();}finally{lock.close();}}
 })();
 try {
  // A surviving task process after an unclean supervisor exit must finish before recovery.
  const workLock=new ServiceLock(data,'background-work-lock.db');workLock.close();
  const file=join(directory,'tasks.db');
  try{const stat=lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid!())throw new Error('Unsafe background task database.');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  db=new DatabaseSync(file);chmodSync(file,0o600);
  db.exec("PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,state TEXT NOT NULL,message TEXT NOT NULL,output TEXT NOT NULL,created TEXT NOT NULL);");
  const gate=new SessionGate(data);try{for(const task of db.prepare("SELECT id FROM tasks WHERE state='running'").all() as {id:string}[])gate.leaveOwner(task.id);}finally{gate.close();}
  db.exec("UPDATE tasks SET state='interrupted' WHERE state='running';");
  privateDirectory(join(socket,'..'));
  try {if(!lstatSync(socket).isSocket())throw new Error('Refusing foreign background control path.');unlinkSync(socket);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  server.on('connection',client=>{
   sockets.add(client);client.on('close',()=>sockets.delete(client));client.on('error',()=>{});client.setTimeout(5000,()=>client.destroy());
   let input=Buffer.alloc(0),handled=false;
   client.on('data',chunk=>{
    if(handled)return;input=Buffer.concat([input,chunk]);if(input.length>limit){client.destroy();return;}
    if(!input.includes(10))return;handled=true;
    try {
     if(stopping)throw new Error('Background runtime is stopping.');
     const request=JSON.parse(input.toString());let result:unknown;
     if(request.op==='status')result={pid:process.pid,active:!!active,tasks:db!.prepare('SELECT state,count(*) AS count FROM tasks GROUP BY state').all(),inference:'explicit submitted tasks only',webui:options.webui?.()??false};
     else if(request.op==='task'&&typeof request.id==='string') {result=db!.prepare('SELECT * FROM tasks WHERE id=?').get(request.id);if(!result)throw new Error('Task not found.');}
     else if(request.op==='submit'&&typeof request.message==='string'&&request.message.trim()&&Buffer.byteLength(request.message)<32000){
      if(Number((db!.prepare("SELECT count(*) AS n FROM tasks WHERE state IN ('queued','running')").get() as {n:number}).n)>=32)throw new Error('Queue full; wait for tasks to finish.');
      const id=randomUUID();db!.prepare('INSERT INTO tasks VALUES (?,?,?,?,?)').run(id,'queued',request.message,'',new Date().toISOString());result={id,state:'queued'};setImmediate(pump);
     }else throw new Error('Use status, submit with message, or task with id.');
     client.end(JSON.stringify({ok:true,result})+'\n');
    }catch(e){client.end(JSON.stringify({ok:false,error:e instanceof Error?e.message:String(e)})+'\n');}
   });
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(socket,()=>{server.off('error',reject);resolve();});});ownedSocket=true;chmodSync(socket,0o600);
  pump();return {close,socket};
 }catch(e){await close();throw e;}
}
export async function backgroundRequest(data:string,request:unknown):Promise<unknown> {
 return new Promise((resolve,reject)=>{
  const client=createConnection(backgroundSocket(data));let input='';
  client.setTimeout(10000,()=>client.destroy(new Error('Background control timed out.')));
  client.on('connect',()=>client.write(JSON.stringify(request)+'\n'));
  client.on('data',chunk=>{input+=chunk.toString();if(input.length>512*1024)client.destroy(new Error('Background response too large.'));});
  client.on('error',()=>reject(new Error('Background runtime unavailable. Check augment.service (systemctl --user status augment.service), or run augment daemon.')));
  client.on('end',()=>{try{const response=JSON.parse(input);if(!response.ok)throw new Error(response.error);resolve(response.result);}catch(e){reject(e);}});
 });
}
export async function backgroundCommand(root:string,data:string,args:string[],demo=false,onShutdown?:(stop:()=>void)=>void):Promise<void> {
 if(args.length){
  if(demo)throw new Error('--demo is only supported by augment daemon.');
  const [op,value,...extra]=args;if(extra.length||!['status','submit','task'].includes(op)||(op==='status'?value!==undefined:!value))throw new Error('Usage: augment daemon [status | submit "message" | task id]');
  console.log(JSON.stringify(await backgroundRequest(data,{op,...(op==='submit'?{message:value}:op==='task'?{id:value}:{})}),null,2));return;
 }
 let requested=false,resolveStop!:()=>void;const stopped=new Promise<void>(r=>resolveStop=r),stop=()=>{requested=true;resolveStop();};
 for(const signal of ['SIGINT','SIGTERM','SIGHUP'] as const)process.once(signal,stop);
 onShutdown?.(stop); // Includes a cooperative signal received before this import.
 let web:import('./webui/server.ts').WebUI|undefined,runtime:Awaited<ReturnType<typeof startBackground>>|undefined;
 try{
  const config=await loadConfig(join(data,'config/augment.toml'));
  if(requested)return;
  runtime=await startBackground(root,data,{demo,webui:()=>!!web});
  if(!requested&&config.webui!==false&&providerConfigured(config.provider)){const {maybeStartWebUI}=await import('./webui-lifecycle.ts');const {DemoProvider}=await import('./providers/demo.ts');web=await maybeStartWebUI({root,dataRoot:data,config,...(demo?{providerFactory:()=>new DemoProvider()}: {})});}
  if(!requested)console.log('Augment background runtime ready (owner-local tasks).'+(web?' WebUI: '+web.url:config.webui===false?' WebUI intentionally disabled.':' WebUI unavailable: configure a provider with augment config.'));
  await stopped;
 }finally{for(const signal of ['SIGINT','SIGTERM','SIGHUP'] as const)process.off(signal,stop);await Promise.all([runtime?.close(),web?.drain()]);}
}
