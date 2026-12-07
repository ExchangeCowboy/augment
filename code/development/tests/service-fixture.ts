import type {ChildProcess} from 'node:child_process';
import {once} from 'node:events';
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));

// Async reads must consume the supplied signal (fetch/readFile), not abandon work in a race.
export async function waitFor<T>(read:(signal:AbortSignal)=>Promise<T>,check:(value:T)=>boolean,{timeout=6000,interval=30,diagnostics=()=>''}:{timeout?:number;interval?:number;diagnostics?:()=>string}={}):Promise<T>{
 const end=performance.now()+timeout,controller=new AbortController();let last='condition not yet satisfied';
 const deadline=setTimeout(()=>controller.abort(),timeout);
 try{
  do{
   try{const value=await read(controller.signal);if(!controller.signal.aborted&&check(value))return value;last='condition not yet satisfied';}catch(error){last=String(error);}
   if(controller.signal.aborted||performance.now()>=end)break;
   await pause(Math.min(interval,Math.max(0,end-performance.now())));
  }while(performance.now()<end);
  throw Error(`Fixture readiness timed out after ${timeout}ms; last cause: ${last}\nChild output: ${diagnostics()}`);
 }finally{clearTimeout(deadline);controller.abort();}
}

/** Only pass a child created by this fixture. Never discover/kill by port or process name. */
export async function stopChild(child:ChildProcess,timeout=12000):Promise<void>{
 if(child.exitCode!==null||child.signalCode!==null)return;
 let timer:NodeJS.Timeout|undefined;
 const exit=once(child,'exit');
 try{
  child.kill('SIGTERM');
  const drained=await Promise.race([exit.then(()=>true),new Promise<false>(r=>{timer=setTimeout(()=>r(false),timeout);})]);
  if(!drained){child.kill('SIGKILL');await exit;throw Error(`Owned service fixture failed to drain after ${timeout}ms; reaped with SIGKILL`);}
 }finally{clearTimeout(timer);}
}
