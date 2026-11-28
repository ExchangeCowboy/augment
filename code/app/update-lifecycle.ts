import { existsSync, readFileSync, mkdirSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Admission is outside the exchanged tree. The updater also checks /proc and
 * hashes immediately before exchange, including older launchers without this guard. */
export function updateAdmission(root:string):void {
 const lock=join(process.env.HOME!,'.cache/augment-bootstrap/updating.json');
 if(!existsSync(lock))return;
 let owner;
 try{owner=JSON.parse(readFileSync(lock,'utf8'));}catch{throw Error('Augment maintenance admission is unreadable. No lock was removed; ask the owner to inspect the active maintenance operation.');}
 if(owner.root!==resolve(root))return;
 try {
  const fields=readFileSync(`/proc/${owner.pid}/stat`,'utf8').split(') ')[1].split(' ');
  if(fields[19]===owner.start&&!['Z','X'].includes(fields[0]))throw new Error(owner.operation==='backup'?'Augment backup is in progress. Wait for it to finish, then reopen this command.':'Augment maintenance/update is in progress. Wait for it to finish, then reopen this command.');
 }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
}

/** SIGTERM drains the current turn, including its transcript save, instead of
 * terminating Node in the middle of a provider/tool call. It never replays work. */
export function gracefulChat(root:string) {
 let stopping=false,closeInput:(()=>void)|undefined;
 const abort=new AbortController();
 const directory=join(process.env.HOME!,'.cache/augment-bootstrap/consumers');
 mkdirSync(directory,{recursive:true,mode:0o700});
 const receipt=join(directory,`${process.pid}.json`);
 const start=readFileSync('/proc/self/stat','utf8').split(') ')[1].split(' ')[19];
 const stop=()=>{stopping=true;console.error('Augment is closing for an update/shutdown. Waiting for the current turn to be saved; reopen chat afterward.');closeInput?.();};
 process.on('SIGTERM',stop);process.on('SIGHUP',stop);
 writeFileSync(receipt,JSON.stringify({root:resolve(root),pid:process.pid,start}),{mode:0o600});
 return {
  signal:abort.signal,
  get stopping(){return stopping;},
  input(close:()=>void){closeInput=close;if(stopping)close();},
  close(){process.off('SIGTERM',stop);process.off('SIGHUP',stop);try{unlinkSync(receipt);rmdirSync(directory);}catch{}},
 };
}
