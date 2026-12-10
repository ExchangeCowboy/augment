import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFile,readdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {AccessPolicy} from '../access.ts';
export type MapPoint={id:string;layer:string;date:string;weight:number};
/** Content-free inventory. Read-only: no database initialization, model call or index. */
export async function memoryMap(root:string){
 const points:MapPoint[]=[],policy=new AccessPolicy(root),id=(key:string)=>createHash('sha256').update(key).digest('hex').slice(0,24);
 const add=(key:string,layer:string,date='',weight=0)=>points.push({id:id(key),layer,date:date.slice(0,10),weight});
 const regular=async(file:string)=>{policy.check(file);try{const s=await lstat(file);return s.isFile()&&!s.isSymbolicLink()?s:null;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}};
 async function lines(relative:string,layer:string){const file=join(root,relative),s=await regular(file);if(!s)return;const text=(await readFile(file,'utf8')).split(/\r?\n/);if(text.at(-1)==='')text.pop();for(let n=0;n<text.length;n++)add(relative+':'+n,layer,s.mtime.toISOString(),1);}
 for(const [layer,relative]of Object.entries({soul:'identity/soul.md',augment:'identity/augment.md',foreground:'identity/user.md'}))await lines(relative,layer);
 async function markdown(relative:string){const folder=join(root,relative);policy.check(folder);try{const s=await lstat(folder);if(!s.isDirectory()||s.isSymbolicLink())return;for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.name.startsWith('.')||entry.isSymbolicLink())continue;const path=relative+'/'+entry.name;if(entry.isDirectory())await markdown(path);else if(entry.isFile()&&/\.md$/i.test(entry.name))await lines(path,path==='memory/corememory.md'?'core':path==='memory/unfinished.md'?'unfinished':'foreground');}}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
 await markdown('memory');
 const file=join(root,'memory/mainmemory.db'),s=await regular(file);
 if(s){const db=new DatabaseSync(file,{readOnly:true});try{db.exec('PRAGMA query_only=ON; BEGIN');const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>String(r.name)));
  add('mainmemory.db','database',s.birthtime.toISOString());
  if(tables.has('messages'))for(const row of db.prepare("SELECT id,recorded_at FROM messages WHERE scope='local-owner'").all())add('message:'+row.id,'database',String(row.recorded_at));
  if(tables.has('sessions'))for(const row of db.prepare("SELECT s.id,MIN(m.recorded_at) AS date FROM sessions s LEFT JOIN messages m ON s.scope=m.scope AND s.id=m.session WHERE s.scope='local-owner' GROUP BY s.id").all())add('session:'+row.id,'sessions',String(row.date??''));
  if(tables.has('memory'))for(const row of db.prepare("SELECT f.id,MIN(m.recorded_at) AS date FROM memory f LEFT JOIN memory_sources r ON f.scope=r.scope AND f.id=r.memory LEFT JOIN messages m ON m.scope=r.scope AND m.id=r.source WHERE f.scope='local-owner' GROUP BY f.id").all())add('fact:'+row.id,'database',String(row.date??''));
  if(tables.has('stack_state'))for(const row of db.prepare("SELECT id,kind FROM stack_state WHERE scope='local-owner' AND kind IN ('note','workspace','reconciliation')").all())add('working:'+row.kind+':'+row.id,'database');
  db.exec('ROLLBACK');
 }finally{db.close();}}
 async function documents(folder:string,prefix=''){policy.check(folder);let entries;try{const s=await lstat(folder);if(!s.isDirectory()||s.isSymbolicLink())return;entries=await readdir(folder,{withFileTypes:true});}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
  for(const entry of entries){if(entry.isSymbolicLink()||entry.name.startsWith('.'))continue;const path=join(folder,entry.name),key=prefix+entry.name;if(entry.isDirectory())await documents(path,key+'/');else if(entry.isFile()&&entry.name.endsWith('.md')){const s=await regular(path);if(s)add('cortex:'+key,'cortex',s.mtime.toISOString(),.5);}}
 }
 await documents(join(root,'data/cortex')); // Maintained canonical mod data path.
 points.sort((a,b)=>a.id.localeCompare(b.id));const revision=createHash('sha256').update(JSON.stringify(points)).digest('hex');return {revision,points};
}
