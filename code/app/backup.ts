import {spawnSync} from 'node:child_process';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeSync} from 'node:fs';
import {loadPersonalName} from './personal-name.ts';
import {AccessPolicy,canonical,inside} from './access.ts';

export type RecoveryResult={ok:boolean;path?:string;error?:string;message?:string;confirmationRequired?:boolean;rollback?:string;freshChatRequired?:boolean;externalLinks?:string[]};
const engine=join(dirname(fileURLToPath(import.meta.url)),'backup.py');
/** Shared native admission: Run Command cannot bypass former backup-tool scope. */
export function checkBackupAccess(root:string,location?:string):void{
 root=canonical(root);const policy=new AccessPolicy(root),target=location===undefined?join(root,'backup'):resolve(location);
 try{policy.check(root);}catch{throw Error('A whole-installation backup is outside this permission scope. Ask the owner to run augment backup directly; do not raise permissions.');}
 if(target!==join(root,'backup'))policy.check(join(target,'.augment-backup-permission-check'),true);
 else if(!policy.grants.some(g=>inside(g,target)))throw Error('Default backup collection is outside this permission scope.');
 if(policy.settings.level!==5&&policy.paths(policy.settings.exclude).some(p=>inside(p,target)||inside(target,p)))throw Error('Backup destination is excluded by the selected filesystem policy.');
}
function engineEnvironment():NodeJS.ProcessEnv{const env:NodeJS.ProcessEnv={...process.env,PYTHONDONTWRITEBYTECODE:'1'};delete env.PYTHONHOME;delete env.PYTHONPATH;return env;}
/** The CLI and model operation use exactly the same engine. Never return contents. */
export async function recovery(root:string,operation:'backup'|'validate',location?:string,agent=false,display?:{notice:(message:string)=>void;docked:()=>boolean}):Promise<RecoveryResult>{
 const notice=display?.notice??((message:string)=>writeSync(2,message.replace(/[\x00-\x1f\x7f-\x9f]/g,' ')+'\n'));
 try{
 root=canonical(root);
 const destination=location===undefined?undefined:resolve(location);
 if(agent){
  if(operation!=='backup')throw Error('Restore must be confirmed directly by the owner using augment restore <path>; open a fresh chat afterward.');
  checkBackupAccess(root,destination);
 }
 const request={root,operation,location:destination,requester:process.pid,quiescent:true,live:true,name:await loadPersonalName(root),progress:operation==='backup',progressDock:display?.docked()??false};
 if(operation==='backup')notice(`Backup starting. Destination collection: ${destination??join(root,'backup')}. Live capture does not stop chat; concurrent installation changes refuse publication.`);
 // The direct owner CLI waits here. Model requests run that same CLI in the
 // managed process runner after their admitted turn; no Agent event loop blocks.
 const child=spawnSync('/usr/bin/python3',[engine],{cwd:'/',input:JSON.stringify(request)+'\n',stdio:['pipe','pipe','inherit'],encoding:'utf8',env:engineEnvironment(),timeout:300_000,killSignal:'SIGTERM',maxBuffer:1024*1024});
 if(child.error)throw Error(`Recovery worker failed (${(child.error as NodeJS.ErrnoException).code??'spawn'}). No backup success was reported.`);
 const line=child.stdout?.trim().split('\n').at(-1);
 if(!line)throw Error(child.signal?`Backup interrupted (${child.signal}); no backup success was reported.`:'Recovery worker exited without a result.');
 const result:RecoveryResult=JSON.parse(line);
 if(!result.ok)throw Error(result.error??'Recovery failed.');
 if(operation==='backup')notice(`Backup verified and complete: ${result.path}`);
 return result;
 }catch(error){if(operation==='backup')notice(`Backup failed: ${error instanceof Error?error.message:String(error)} Your chat remains open; no success was reported.`);throw error;}
}

export async function recoveryCommand(root:string,args:string[]):Promise<void>{
 const operation=args[0],location=args[1];
 if(operation==='backup'){
  const result=await recovery(root,'backup',location);console.log(`${result.message}\n${result.path}`);
  if(result.externalLinks?.length)console.log(`External dependencies: ${result.externalLinks.join(', ')} (links only; no external files copied).`);
  return;
 }
 if(!location)throw Error('Usage: augment restore <backup-folder>');
 const source=resolve(location);await recovery(root,'validate',source);
 if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('Restore requires direct owner confirmation in an interactive terminal. No --yes bypass.');
 const {createInterface}=await import('node:readline/promises');
 const input=createInterface({input:process.stdin,output:process.stdout});
 let answer:string;try{answer=await input.question('Replace this whole Augment installation with this backup? Current installation is kept as rollback; services stay stopped and a fresh chat is required. [y/N] ');}finally{input.close();}
 if(!/^y(?:es)?$/i.test(answer.trim())){console.log('Restore cancelled.');return;}
 if(!process.execve)throw Error('Restore requires Node 24+ on Linux.');
 const env=Object.fromEntries(Object.entries(engineEnvironment()).filter((entry):entry is [string,string]=>entry[1]!==undefined));
 // Replace the CLI itself: lifecycle shutdown never waits on its own Node parent.
 process.execve('/usr/bin/python3',['/usr/bin/python3',engine,'--restore',root,source],env);
}
