import {existsSync,lstatSync,mkdirSync,renameSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

/** Persistent mod state, separate from package code and core memory. No merging.
 * The updater and first-use runtime share the OS-locked migration implementation.
 * Ordinary reads after migration do not spawn a helper or recreate legacy paths.
 */
export function modDataDirectory(root:string,name:string,legacy?:string):string{
 if(!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name))throw Error('Invalid mod data name.');
 const base=join(root,'data'),target=join(base,name);
 for(const path of [root,base]){
  if(existsSync(path)){const s=lstatSync(path);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Mod data directory must not traverse links.');}
  else mkdirSync(path,{mode:0o700});
 }
 const files:Record<string,string[]>={a2a:['a2a.db','backchatter.db'],'teach-agent':['teach.db']};
 const migrating=legacy&&existsSync(join(root,legacy))||(files[name]??[]).some(file=>['','-wal','-shm','-journal'].some(s=>existsSync(join(root,'memory',file)+s)));
 if(migrating){
  const env:NodeJS.ProcessEnv={...process.env,PYTHONDONTWRITEBYTECODE:'1'};delete env.PYTHONHOME;delete env.PYTHONPATH;
  const done=spawnSync('/usr/bin/python3',[fileURLToPath(new URL('./mod_data.py',import.meta.url)),root,name],{encoding:'utf8',env,timeout:30000,cwd:'/'});
  let result;try{result=JSON.parse(done.stdout);}catch{throw Error('Mod data migration unavailable; original state retained.');}
  if(done.status!==0||!result.ok)throw Error(result.error??'Mod data migration failed.');
 }
 if(!existsSync(target))mkdirSync(target,{mode:0o700});
 const s=lstatSync(target);if(!s.isDirectory()||s.isSymbolicLink())throw Error('Unsafe mod data directory.');
 return target;
}

/** Core learning state belongs beside core memory, not in mod-owned data. */
export function skillLearningDatabase(root:string):string{
 const legacy=join(root,'private','skill-learning','changes.db');
 if(['','-wal','-shm','-journal'].some(s=>{try{lstatSync(legacy+s);return true;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}})){
  const env:NodeJS.ProcessEnv={...process.env,PYTHONDONTWRITEBYTECODE:'1'};delete env.PYTHONHOME;delete env.PYTHONPATH;
  const done=spawnSync('/usr/bin/python3',[fileURLToPath(new URL('./mod_data.py',import.meta.url)),root,'skill-learning'],{encoding:'utf8',env,timeout:30000,cwd:'/'});
  let result;try{result=JSON.parse(done.stdout);}catch{throw Error('Skill learning migration unavailable; original state retained.');}
  if(done.status!==0||!result.ok)throw Error(result.error??'Skill learning migration failed.');
 }
 return join(root,'memory','skill-learning.db');
}

/** Rename the package directory only when there is exactly one case variant. */
export function migrateModPackages(root:string):void{
 const old=join(root,'Mods'),target=join(root,'mods');
 if(!existsSync(old))return;
 if(existsSync(target))throw Error('Both Mods/ and mods/ exist; refusing a conflicting case merge.');
 if(lstatSync(old).isSymbolicLink()||!lstatSync(old).isDirectory())throw Error('Unsafe legacy Mods directory.');
 renameSync(old,target);
}

/** Retire only declared stock interface paths; preserve every edit inertly. */
export function retireStockPaths(root:string):void{
 const env:NodeJS.ProcessEnv={...process.env,PYTHONDONTWRITEBYTECODE:'1'};delete env.PYTHONHOME;delete env.PYTHONPATH;
 const done=spawnSync('/usr/bin/python3',[fileURLToPath(new URL('./retired_paths.py',import.meta.url)),root,fileURLToPath(new URL('./remaining-mods-migration.json',import.meta.url))],{encoding:'utf8',env,timeout:30000,cwd:'/'});
 if(done.status!==0||done.error)throw Error(done.stderr?.trim()||'Vault interface retirement failed; original content retained.');
}
