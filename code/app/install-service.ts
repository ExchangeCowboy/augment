import {mkdir,readFile,writeFile,rm,lstat,mkdtemp} from 'node:fs/promises';
import {join,resolve,isAbsolute} from 'node:path';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';

export type ServiceRun=(executable:string,args:string[])=>Promise<{stdout:string;status:number}>;
export const serviceRun:ServiceRun=async(executable,args)=>{
 const result=spawnSync(executable,args,{encoding:'utf8',stdio:['inherit','pipe','pipe']});
 if(result.error)throw new Error(`${executable} unavailable: ${result.error.message}`);
 if(result.status===null || (result.status!==0 && !(args.includes('show') && /^LoadState=not-found$/m.test(result.stdout))))throw new Error(`${executable} ${args.join(' ')} failed (${result.status}): ${result.stderr.trim()}`);
 return {stdout:result.stdout,status:result.status};
};
function quote(value:string):string{
 if(/[\x00-\x1f\x7f]/.test(value))throw new Error('Service paths may not contain control characters.');
 return '"'+value.replaceAll('\\','\\\\').replaceAll('"','\\"').replaceAll('%','%%')+'"';
}
export function serviceUnit(cli:string,node:string,data:string,mode:"webui"|"serve"|"daemon"="webui"):string{
 return `[Unit]\nDescription=Augment ${mode === "daemon" ? "owner-local task harness" : mode === "serve" ? "commissioned A2A harness" : "native WebUI"} background runtime\nAfter=network.target\n\n[Service]\nType=simple\nExecStart=${quote(node).replaceAll('$',()=> '$$')} ${quote(cli).replaceAll('$',()=> '$$')} ${mode}\nEnvironment=${quote('AUGMENT_DATA_DIR='+data)}\nRestart=on-failure\nRestartSec=5\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`;
}
export async function installService(options:{cli:string;node:string;data:string;configHome:string;username:string;run?:ServiceRun;webui?:boolean;mode?:"webui"|"serve"|"daemon";onOwnership?:(owned:boolean)=>Promise<void>;onReady?:(rollback:()=>Promise<void>)=>void}):Promise<string>{
 if((options.mode??'webui')==='webui'&&options.webui===false)throw new Error('Service requires webui = true. Enable it explicitly or rerun and choose no service.');
 const run=options.run??serviceRun;
 const target=join(options.configHome,'systemd/user/augment.service');
 const unit=serviceUnit(options.cli,options.node,options.data,options.mode);
 const refuseFile=async(path:string)=>{
  try{await lstat(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  throw new Error(`Service unit already exists: ${path}. Review/manage it manually; installer will not overwrite it.`);
 };
 let existing=false;try{await lstat(target);existing=true;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 if(existing){
  const {ownedService}=await import('./uninstall.ts');
  if(!await ownedService(resolve(options.cli,'../..'),target,unit))throw new Error('Service unit already exists and is unregistered, changed, or uses another mode/runtime. Review/manage it manually; no unit was changed.');
  const checked=async(args:string[])=>{const result=await run('systemctl',['--user',...args]);if(result.status!==0)throw new Error('Owned service operation failed.');return result.stdout;};
  const verify=async()=>{if(!await ownedService(resolve(options.cli,'../..'),target,unit))throw new Error('Service ownership changed.');const state=await checked(['show','--property=LoadState','--property=FragmentPath','--property=Transient','augment.service']);if(!state.split('\n').includes('LoadState=loaded')||!state.split('\n').includes('FragmentPath='+resolve(target))||!state.split('\n').includes('Transient=no'))throw new Error('Manager-resolved service ownership mismatch.');};
  await verify();await checked(['enable','--now','augment.service']);await verify();await checked(['is-enabled','--quiet','augment.service']);await checked(['is-active','--quiet','augment.service']);return target;
 }
 await refuseFile(target); // lstat also refuses masks and dangling symlinks.
 const invoke=async(exe:string,args:string[])=>{const result=await run(exe,args);if(result.status!==0)throw new Error(`${exe} failed (${result.status}).`);return result.stdout;};
 const inspect=async()=>{
  const result=await run('systemctl',['--user','show','--all','--property=LoadState','--property=FragmentPath','--property=Transient','--property=UnitFileState','augment.service']);
  const properties=Object.fromEntries(result.stdout.trim().split('\n').map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
  if(!['LoadState','FragmentPath','Transient','UnitFileState'].every(key=>Object.hasOwn(properties,key)) || (result.status!==0 && !(result.status===1 && properties.LoadState==='not-found')))throw new Error('Service ownership unverifiable; manager query failed or incomplete.');
  return properties;
 };
 const vacant=async()=>{
  const state=await inspect();
  if(state.LoadState!=='not-found'||state.FragmentPath!==''||state.Transient!=='no'||state.UnitFileState!=='')throw new Error('Existing manager-resolved service conflict; review/manage augment.service manually.');
  const paths=(await invoke('systemd-analyze',['--user','unit-paths'])).trim().split('\n');
  if(!paths.length||paths.some(path=>!isAbsolute(path)))throw new Error('Service search paths unverifiable.');
  for(const path of paths)await refuseFile(join(path,'augment.service'));
 };
 const ownFragment=async()=>{
  const state=await inspect();
  if(state.LoadState!=='loaded'||state.FragmentPath!==resolve(target)||state.Transient!=='no'||!(await lstat(target)).isFile()||await readFile(target,'utf8')!==unit)throw new Error('Service fragment ownership mismatch; no foreign unit will be stopped or removed.');
 };
 await invoke('systemctl',['--user','show-environment']);
 await vacant();
 // Validate before publishing a fragment or altering linger/manager state.
 const staging=await mkdtemp(join(tmpdir(),'augment-unit-'));
 try {
  const candidate=join(staging,'augment.service');await writeFile(candidate,unit,{mode:0o600});
  await invoke('systemd-analyze',['--user','verify',candidate]);
 } finally {await rm(staging,{recursive:true,force:true});}
 const linger=await invoke('loginctl',['show-user',options.username,'--property=Linger']);
 if(!/^Linger=yes$/m.test(linger)){
  await invoke('loginctl',['enable-linger',options.username]);
  if(!/^Linger=yes$/m.test(await invoke('loginctl',['show-user',options.username,'--property=Linger'])))throw new Error('Linger verification failed; service not installed.');
 }
 await vacant(); // Recheck after authorization, before creating the unit.
 await mkdir(join(options.configHome,'systemd/user'),{recursive:true});
 await options.onOwnership?.(true); // Preserve destination if interrupted during service creation.
 await writeFile(target,unit,{flag:'wx',mode:0o600});
 try{
  if(await readFile(target,'utf8')!==unit)throw new Error('Service unit readback mismatch.');
  await invoke('systemctl',['--user','daemon-reload']);
  await ownFragment();
  await invoke('systemctl',['--user','enable','--now','augment.service']);
  await ownFragment();
  await invoke('systemctl',['--user','is-enabled','--quiet','augment.service']);
  await invoke('systemctl',['--user','is-active','--quiet','augment.service']);
  await ownFragment();
  const {registerOwnedService} = await import('./uninstall.ts');
  await registerOwnedService(resolve(options.cli,'../..'),target,unit);
  options.onReady?.(async()=>{
   await ownFragment();
   await invoke('systemctl',['--user','disable','--now','augment.service']);
   await ownFragment();
   await rm(target);
   await invoke('systemctl',['--user','daemon-reload']);
   await options.onOwnership?.(false);
  });
  return target;
 }catch(error){
  // Ambiguous ownership leaves the unit for manual review; never stop a foreign unit.
  if(await ownFragment().then(()=>true,()=>false)){
   await invoke('systemctl',['--user','disable','--now','augment.service']);
   if(await ownFragment().then(()=>true,()=>false)){
    await rm(target);
    await run('systemctl',['--user','daemon-reload']).catch(()=>{});
    await options.onOwnership?.(false);
   }
  }
  throw error;
 }
}
