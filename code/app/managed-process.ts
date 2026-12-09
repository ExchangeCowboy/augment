import {randomUUID} from 'node:crypto';
import {mkdirSync,lstatSync,readFileSync,writeFileSync,renameSync,realpathSync,existsSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {runProcess,type ProcessResult} from './process.ts';
import {withAccessLock} from './access.ts';
import type {Tools} from './tools.ts';

export type ProcessState='queued'|'running'|'succeeded'|'failed'|'cancelled'|'timed_out'|'unknown';
export type ProcessJob={id:string;session:string;state:ProcessState;startedAt:string;finishedAt?:string;pid?:number;progress?:string;result?:ProcessResult;error?:string};
type Owned={root:string;record:ProcessJob;controller:AbortController;done:Promise<void>;release:()=>void};
const live=new Map<string,Owned>();
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function folder(root:string){const path=join(root,'app/temp/command-jobs');mkdirSync(path,{recursive:true,mode:0o700});if(lstatSync(path).isSymbolicLink()||realpathSync(path)!==path)throw Error('Unsafe managed process receipt directory.');return path;}
function persist(root:string,job:ProcessJob){const file=join(folder(root),job.id+'.json'),temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,JSON.stringify(job)+'\n',{flag:'wx',mode:0o600});renameSync(temporary,file);}
function notify(tools:Tools,record:ProcessJob){try{tools.processEvent?.({type:'process_status',id:record.id,state:record.state,text:record.progress??record.error??'Run Command job '+record.state});}catch{/* A UI failure cannot change the worker's observed outcome. */}}
function key(root:string,id:string){return root+'\0'+id;}
/** Durable receipts never cause replay. Only this runtime's original handle can cancel. */
export function processStatus(tools:Tools,id:string,cancel=false):ProcessJob{
 if(!ID.test(id))throw Error('Expected exact managed process job ID.');
 const current=live.get(key(tools.root,id));
 let record:ProcessJob;
 if(current)record=current.record;
 else{const file=join(folder(tools.root),id+'.json');if(lstatSync(file).isSymbolicLink())throw Error('Unsafe process receipt.');record=JSON.parse(readFileSync(file,'utf8'));if(record.id!==id||!['queued','running','succeeded','failed','cancelled','timed_out','unknown'].includes(record.state))throw Error('Invalid process receipt.');}
 if(record.session!==tools.sessionId)throw Error('Managed process belongs to a different conversation.');
 if(!current&&['queued','running'].includes(record.state)){
  record={...record,state:'unknown',error:'Original worker handle is unavailable. Effects may have occurred or still be in flight; inspect state, do not replay or signal a guessed PID.'};persist(tools.root,record);
 }
 if(cancel){if(current&&['queued','running'].includes(record.state)){current.controller.abort();current.release();}else if(record.state==='unknown')throw Error('Cannot cancel without the original worker handle; inspect state, do not replay.');}
 return structuredClone(record);
}

/** Launch through the same process-group runner and retain the policy admission lock. */
export async function startProcess(tools:Tools,invocation:()=>{executable:string;args:string[];env:NodeJS.ProcessEnv},timeoutMs:number,defer=false):Promise<ProcessJob>{
 if([...live.values()].filter(j=>j.root===tools.root&&['queued','running'].includes(j.record.state)).length>=8)throw Error('Managed process capacity reached; inspect existing jobs.');
 const record:ProcessJob={id:randomUUID(),session:tools.sessionId,state:defer?'queued':'running',startedAt:new Date().toISOString(),...(defer?{progress:'Waiting for the admitted chat turn to finish; no process launched yet.'}:{})};
 persist(tools.root,record);
 const controller=new AbortController();
 let started!:(value:ProcessJob)=>void,failed!:(error:Error)=>void;
 const admission=new Promise<ProcessJob>((resolve,reject)=>{started=resolve;failed=reject;});
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);
 const turnSignal=tools.turnSignal;
 const cancelAdmission=()=>{controller.abort();release();};
 turnSignal?.addEventListener('abort',cancelAdmission,{once:true});
 const owned:Owned={root:tools.root,record,controller,release,done:Promise.resolve()};live.set(key(tools.root,record.id),owned);
 owned.done=gate.then(()=>withAccessLock(tools.root,true,async()=>{
  if(controller.signal.aborted)throw Error('Cancelled before process launch; no command executed.');

  const command=invocation();persist(tools.root,record);
  const result=await runProcess(command.executable,command.args,{cwd:tools.cwd,env:command.env,timeoutMs,signal:controller.signal,
   onStart:pid=>{turnSignal?.removeEventListener('abort',cancelAdmission);record.pid=pid;record.state='running';record.progress='Process started.';try{persist(tools.root,record);notify(tools,record);started(structuredClone(record));}catch{controller.abort();failed(Error('Process started but receipt persistence failed; inspect state before retrying.'));}},
   onOutput:(_stream,text)=>{record.progress=text.replace(/[\x00-\x1f\x7f-\x9f]/g,' ').trim().slice(-300);notify(tools,record);},
  });
  record.result=result;record.finishedAt=new Date().toISOString();record.state=result.interrupted?'cancelled':result.timedOut?'timed_out':result.exitCode===0?'succeeded':'failed';
  if(record.state!=='succeeded')record.error='Process '+record.state+'. Side effects may have occurred; inspect state before retrying.';
  persist(tools.root,record);notify(tools,record);
 })).catch(error=>{
  record.state=record.pid?'unknown':controller.signal.aborted?'cancelled':'failed';record.finishedAt=new Date().toISOString();record.error=record.pid?'Worker/receipt failed; effects uncertain. Inspect state, do not replay.':error instanceof Error?error.message:'Process admission failed.';
  try{persist(tools.root,record);}catch{/* Keep unknown in memory if storage is unavailable. */}notify(tools,record);failed(Error(record.error));
 }).finally(()=>turnSignal?.removeEventListener('abort',cancelAdmission));
 if(defer){notify(tools,record);tools.afterTurn.push(release);admission.catch(()=>{});return structuredClone(record);}
 release();return admission;
}
export async function closeManagedProcesses(root:string):Promise<void>{const owned=[...live.values()].filter(j=>j.root===root);for(const job of owned)if(['queued','running'].includes(job.record.state)){job.controller.abort();job.release();}await Promise.all(owned.map(j=>j.done));}
export function processJobs(root:string,session:string):ProcessJob[]{
 const directory=join(root,'app/temp/command-jobs');if(!existsSync(directory))return [];
 return readdirSync(folder(root)).filter(name=>ID.test(name.replace(/\.json$/,''))&&name.endsWith('.json')).flatMap(name=>{try{return [processStatus({root,sessionId:session} as Tools,name.slice(0,-5))];}catch{return [];}});
}
