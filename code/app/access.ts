import { configText } from './config-text.ts';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, lstatSync } from 'node:fs';
import { dirname, basename, resolve, join, relative, isAbsolute } from 'node:path';
import { parse, stringify } from 'smol-toml';
import { readFile } from 'node:fs/promises';
import { commitConfiguration } from './config-transaction.ts';

export type AccessSettings={level:number;paths:string;exclude:string};
export const ACCESS_LABELS=['Locked Down','Augment folder; identity and config read-only','Augment folder; config read-only','Custom Advanced','I paid for the whole computer'];
/** Kernel lock on the stable root directory inode, not an agent-removable lockfile.
 * Readers admit model operations; owner policy changes wait for all admitted work.
 * This is cooperative harness coordination; trusted external mod code is not isolated.
 */
export async function withAccessLock<T>(root:string,shared:boolean,work:()=>Promise<T>):Promise<T>{
 if(process.platform!=='linux'||!existsSync('/usr/bin/flock'))throw Error('Access policy requires Linux flock; no unlocked fallback.');
 const lock=spawn('/usr/bin/flock',[shared?'--shared':'--exclusive',canonical(root),'/bin/sh','-c','printf "READY\\n"; cat >/dev/null'],{stdio:['pipe','pipe','pipe']});
 let error='';lock.stderr.on('data',s=>{error+=s;});lock.stdin.on('error',()=>{});
 let resolveClosed:()=>void;const closed=new Promise<void>(r=>{resolveClosed=r;});lock.once('close',()=>resolveClosed());
 try{
  await new Promise<void>((ready,reject)=>{lock.once('error',reject);lock.stdout.once('data',()=>ready());lock.once('close',()=>reject(Error('Access lock unavailable: '+error)));});
  return await work();
 }finally{lock.stdin.end();await closed;}
}

export function parseAccess(value:unknown):AccessSettings {
 if(value===undefined)return {level:3,paths:'',exclude:''};
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('access must be a table.');
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!['level','paths','exclude'].includes(k))||!Number.isInteger(v.level??3)||Number(v.level??3)<1||Number(v.level??3)>5||['paths','exclude'].some(k=>v[k]!==undefined&&(typeof v[k]!=='string'||/[\0\r\n]/.test(v[k] as string))))throw Error('access requires level 1–5 and comma-separated paths/exclude strings.');
 return {level:Number(v.level??3),paths:(v.paths??'') as string,exclude:(v.exclude??'') as string};
}
export function canonical(path:string):string {
 let p=resolve(path),suffix:string[]=[];
 while(!existsSync(p)){if(dirname(p)===p)throw Error('Cannot resolve access path.');suffix.unshift(basename(p));p=dirname(p);}
 return resolve(realpathSync(p),...suffix);
}
export function inside(root:string,path:string){const r=relative(root,path);return r===''||(!r.startsWith('../')&&r!=='..'&&!isAbsolute(r));}
export class AccessPolicy {
 root:string;settings:AccessSettings;
 constructor(root:string,settings?:AccessSettings){this.root=canonical(root);const file=join(this.root,'config','augment.toml');this.settings=settings??parseAccess(existsSync(file)?parse(readFileSync(file,'utf8')).access:undefined);}
 paths(value:string){return value.split(',').map(s=>s.trim()).filter(Boolean).map(s=>canonical(resolve(this.root,s)));}
 get grants(){const l=this.settings.level;return l===1?[join(this.root,'workspace')]:l===4?this.paths(this.settings.paths):[l===5?'/':this.root];}
 check(path:string,write=false){
  const target=canonical(path),identity=join(this.root,'identity'),config=join(this.root,'config');
  // Owner-selected full-account mode has no Augment filesystem exclusions.
  if(this.settings.level===5)return target;
  const hidden=this.privatePaths();
  if(hidden.some(p=>inside(p,target)||write&&inside(target,p)))throw Error('Private runtime state and opaque recovery snapshots are not model-accessible.');
  if(!this.grants.some(g=>inside(g,target)))throw Error(`Access level ${this.settings.level}: path is outside explicit scope: ${path}.`);
  if(write){
   const protectedPaths=[join(identity,'augment.md'),join(identity,'souloverride.md'),...(this.settings.level===2?[identity,config]:this.settings.level===3?[config]:[]),...this.paths(this.settings.exclude)];
   if(protectedPaths.some(p=>inside(p,target)||inside(target,p)))throw Error(`Access policy: read-only target or protected parent: ${path}.`);
   // Fixed destination writers must not follow an owner-file alias.
   let p=resolve(path);while(p!==dirname(p)){if(existsSync(p)&&lstatSync(p).isSymbolicLink())throw Error('Write path traverses a symbolic link.');p=dirname(p);}
  }
  return target;
 }
 shell(command:string,cwd:string):{executable:string;args:string[];env:NodeJS.ProcessEnv}{
  this.check(cwd);
  // Keep the same minimal credential-free environment in both execution modes.
  const env:NodeJS.ProcessEnv={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:cwd,LANG:process.env.LANG??'C.UTF-8',TERM:process.env.TERM??'dumb',TMPDIR:'/tmp'};
  if(this.settings.level===5)return {executable:'/bin/sh',args:['-c',command],env};
  if(process.platform!=='linux')throw Error('Hard shell access enforcement currently requires Linux and bubblewrap.');
  if(!existsSync('/usr/bin/bwrap'))throw Error('run-command requires bubblewrap (/usr/bin/bwrap). Rerun the Augment installer to install the required distro package; no unsandboxed fallback.');
  const args=['--die-with-parent','--new-session','--unshare-all','--unshare-user','--share-net','--disable-userns','--cap-drop','ALL'];
  const bind=(p:string,ro=false)=>{if(existsSync(p))args.push(ro?'--ro-bind':'--bind',p,p);};
  // No host /proc or /dev, home, /etc or /run blanket reads in restricted modes.
  const whole=this.grants.includes('/');
  if(whole)bind('/');
  else {
   args.push('--tmpfs','/');
   for(const p of ['/usr/bin','/usr/sbin','/usr/lib','/usr/lib64','/usr/libexec'])bind(p,true);
   for(const p of ['/bin','/sbin','/lib','/lib64'])if(existsSync(p)){const target=realpathSync(p);if(target!==p)args.push('--symlink',target,p);else bind(p,true);}
   for(const p of ['/etc/resolv.conf','/etc/hosts','/etc/nsswitch.conf','/etc/ssl/certs','/etc/ld.so.cache'])bind(p,true);
   for(const p of [...this.grants].sort((a,b)=>a.split("/").length-b.split("/").length))bind(p);
  }
  // Pin every ancestor as a mountpoint: writable parent rename/replacement must fail.
  const identity=join(this.root,'identity');
  const protections=[identity,...(this.settings.level===2||this.settings.level===3?[join(this.root,'config')]:[]),...this.paths(this.settings.exclude)];
  const visible=[...new Set(protections.flatMap(path=>this.grants.flatMap(g=>inside(g,path)?[path]:inside(path,g)?[g]:[])))];
  const pinned=new Set<string>();
  for(const path of visible)for(let p=dirname(path);p!=='/';p=dirname(p))if(this.grants.some(g=>inside(g,p)))pinned.add(p);
  for(const p of [...pinned].sort((a,b)=>a.split('/').length-b.split('/').length))bind(p);
  for(const p of visible.sort((a,b)=>a.split('/').length-b.split('/').length))bind(p,true);
  // Hide private runtime key/store even when a broader grant includes its parent.
  for(const privateRoot of this.privatePaths())for(const hidden of this.grants.flatMap(g=>inside(g,privateRoot)?[privateRoot]:inside(privateRoot,g)?[g]:[]))if(existsSync(hidden))args.push('--tmpfs',hidden);
  // The actual private Node executable is a runtime dependency, not a home-directory grant.
  if(!whole)bind(process.execPath,true);
  args.push('--proc','/proc','--dev','/dev','--tmpfs','/tmp');
  if(!whole)args.push('--remount-ro','/');
  args.push('--chdir',canonical(cwd),'/bin/sh','-c',command);
  return {executable:'/usr/bin/bwrap',args,env};
 }
 backups():string[]{
  try{const value:unknown=JSON.parse(readFileSync(join(this.root,'private/backup-locations.json'),'utf8'));return Array.isArray(value)?value.filter((p):p is string=>typeof p==='string'&&isAbsolute(p)):[];}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw Error('Invalid private backup registry.');}
 }
 privatePaths():string[]{const all=[...new Set([join(this.root,'private'),join(this.root,'data/password-vault'),join(this.root,'backup'),...this.backups()])];return all.filter(p=>!all.some(parent=>p!==parent&&inside(parent,p)));}
}
const START='<!-- augment:access:start -->',END='<!-- augment:access:end -->';
export function accessBlock(before:string,policy:AccessPolicy){
 const body=[START,'## Agent filesystem access',`Selected: ${policy.settings.level}. ${ACCESS_LABELS[policy.settings.level-1]}`,`Model data reads and writes are confined to: ${policy.grants.join(', ')||'(no grants)'}.`,`Read-only exclusions: ${policy.settings.level===5?'(not applied in Level 5)':policy.settings.exclude||'(none)'}. Excluded means readable, not writable.`,policy.settings.level===5?`Level 5 runs directly as the existing OS account, without Bubblewrap or Augment filesystem restrictions. Identity, configuration, exclusions and outside paths are writable subject to OS permissions. No automatic sudo or elevated privileges; child environments still omit provider credentials and runtime injection variables.`:`At levels 1–4, identity/augment.md and identity/souloverride.md are agent-read-only, including delete, rename and replacement. Shells see the whole identity directory read-only. Checked soul/user tools may write only where this level permits. Runtime binaries/libraries have separate read-only mounts, not global model-data grants.`,`Only the owner can select /permission 1–5. Level 4 paths are comma-separated explicit grants in config/augment.toml; no outside-path data reads are granted. Level 5 uses existing OS account privileges, not elevated privileges. Trusted third-party mods and remote hosts are not sandboxed by this policy.`,END].join('\n');
 const s=before.indexOf(START),e=before.indexOf(END);
 if(s<0&&e<0)return before+'\n\n'+body+'\n';
 if(s<0||e<s||before.indexOf(START,s+START.length)>=0||before.indexOf(END,e+END.length)>=0)throw Error('Malformed access block; nothing overwritten.');
 return before.slice(0,s)+body+before.slice(e+END.length);
}
export async function savePermission(root:string,level:number){
 if(!Number.isInteger(level)||level<1||level>5)throw Error("Select /permission 1–5.");
 return withAccessLock(root,false,()=>savePermissionUnlocked(root,level));
}
/** Owner surfaces share the native policy transaction and admitted-operation lock. */
export async function saveAccessSettings(root:string,value:unknown,expectedSource:string){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Expected native access settings');
 const settings=parseAccess(value);
 return withAccessLock(root,false,()=>savePermissionUnlocked(root,settings.level,settings,expectedSource));
}
async function savePermissionUnlocked(root:string,level:number,custom?:AccessSettings,expectedSource?:string){
 if(!Number.isInteger(level)||level<1||level>5)throw Error('Select /permission 1–5.');
 const config=join(root,'config','augment.toml'),file=join(root,'identity','augment.md');
 const before=await readFile(config,'utf8');if(expectedSource!==undefined&&before!==expectedSource)throw Object.assign(Error('Configuration changed. Reload permissions before saving.'),{status:409});
 const document=parse(before),settings=custom??parseAccess(document.access);
 document.access={...settings,level};const policy=new AccessPolicy(root,{...settings,level});
 const identity=await readFile(file,'utf8');
 await commitConfiguration([{path:config,before,content:configText(before,document)},{path:file,before:identity,content:accessBlock(identity,policy)}],join(root,'config'));
 return policy;
}
export async function renderAccess(root:string){const file=join(root,'identity','augment.md'),before=await readFile(file,'utf8');const content=accessBlock(before,new AccessPolicy(root));if(content!==before)await commitConfiguration([{path:file,before,content}],join(root,'config'));}
export async function handlePermission(message:string,ui:{notice:(s:string)=>void;error:(e:unknown)=>void},root:string){
 if(!/^\/permission(?:\s|$)/.test(message))return false;
 try{const match=/^\/permission\s+([1-5])$/.exec(message);if(message!=='/permission'&&!match)throw Error('Select /permission 1–5.');const policy=match?await savePermission(root,Number(match[1])):new AccessPolicy(root);ui.notice(`Selected: ${policy.settings.level}. ${ACCESS_LABELS[policy.settings.level-1]}\n`+ACCESS_LABELS.map((v,i)=>`${i+1}. ${v}`).join('\n')+'\nUse /permission #. Custom Advanced: edit [access] paths and exclude as comma-separated paths in config/augment.toml.');}catch(e){ui.error(e);}return true;
}
