import {createCipheriv,createDecipheriv,randomBytes,randomUUID,createHash,createHmac} from 'node:crypto';
import {mkdirSync,lstatSync,readFileSync,writeFileSync,constants,openSync,closeSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {modDataDirectory} from '../../app/mod-data.ts';

import {VaultDiagnostic} from './diagnostics.ts';
export const vaultError=()=>Error('Password vault operation rejected or unavailable; no password was returned.');
export type Metadata={id:string;title:string;target:string;username:string;has_password:boolean;revision:number;source:string|null;source_revision:number|null};
export type Credential={title:string;target:string;username:string;password:string};
export function text(value:unknown,max=2048):string{if(typeof value!=='string'||!value.length||value.length>max||/[\x00-\x1f\x7f]/.test(value))throw vaultError();return value;}
export function credential(v:any):Credential{if(!v||Object.keys(v).sort().join(',')!=='password,target,title,username')throw vaultError();return {title:text(v.title,200),target:text(v.target),username:text(v.username,512),password:text(v.password,8192)};}
export function seal(key:Buffer,value:unknown,aad:string):string{const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));const body=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);return Buffer.concat([iv,c.getAuthTag(),body]).toString('base64url');}
export function unseal(key:Buffer,value:string,aad:string):any{const b=Buffer.from(value,'base64url');const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]).toString());}
export function digest(value:unknown){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function secure(path:string,directory=false){const s=lstatSync(path);if(s.isSymbolicLink()||(directory?!s.isDirectory():!s.isFile())||(s.mode&0o077)||s.uid!==process.getuid?.())throw vaultError();}
/** Account-protected local key, authenticated encrypted records; not a same-UID shell boundary. */
export class Vault {
 private db:DatabaseSync;private key:Buffer;
 constructor(root:string){
  const dir=modDataDirectory(root,'password-vault','private/password-vault');secure(join(root,'data'),true);secure(dir,true);
  const keyFile=join(dir,'key');try{writeFileSync(keyFile,randomBytes(32),{flag:'wx',mode:0o600});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw vaultError();}
  secure(keyFile);const fd=openSync(keyFile,constants.O_RDONLY|constants.O_NOFOLLOW);try{this.key=readFileSync(fd);}finally{closeSync(fd);}if(this.key.length!==32)throw vaultError();
  const file=join(dir,'vault.db');try{writeFileSync(file,'',{flag:'wx',mode:0o600});}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw vaultError();}secure(file);
  this.db=new DatabaseSync(file);this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS entries(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,body TEXT); CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,hash TEXT NOT NULL,receipt TEXT NOT NULL); CREATE TABLE IF NOT EXISTS outgoing(id TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,body TEXT NOT NULL);');
 }
 close(){this.db.close();this.key.fill(0);}
 sshPin(endpoint:string):string|undefined{this.db.exec('CREATE TABLE IF NOT EXISTS ssh_hosts(endpoint TEXT PRIMARY KEY,fingerprint TEXT NOT NULL)');return (this.db.prepare('SELECT fingerprint FROM ssh_hosts WHERE endpoint=?').get(endpoint) as any)?.fingerprint;}
 trustSSH(endpoint:string,fingerprint:string){this.transaction(()=>{const old=this.sshPin(endpoint);if(old&&old!==fingerprint)throw vaultError();this.db.prepare('INSERT OR IGNORE INTO ssh_hosts VALUES (?,?)').run(endpoint,fingerprint);});}
 resetSSH(id:string,expected:number,endpoint:string,oldPin:string){return this.transaction(()=>{if(this.sshPin(endpoint)!==oldPin)throw vaultError();const removed=this.erase(id,expected);this.db.prepare('DELETE FROM ssh_hosts WHERE endpoint=? AND fingerprint=?').run(endpoint,oldPin);return removed;});}
 private row(id:string):any{text(id,256);return this.db.prepare('SELECT * FROM entries WHERE id=?').get(id);}
 private metadata(row:any):Metadata{const {password,...v}=unseal(this.key,row.body,row.id);return {...v,id:row.id,revision:row.revision,has_password:!!password};}
 list():Metadata[]{return this.db.prepare('SELECT * FROM entries WHERE body IS NOT NULL ORDER BY id').all().map(r=>this.metadata(r));}
 get(id:string):Metadata|undefined{const r=this.row(id);return r?.body?this.metadata(r):undefined;}
 revision(id:string):number{return this.row(id)?.revision??0;}
 // Runtime-only callback: never exported through a tool result.
 use<T>(id:string,work:(c:Credential)=>T):T{const row=this.row(id);if(!row?.body)throw vaultError();const {title,target,username,password}=unseal(this.key,row.body,id);return work({title,target,username,password});}
 private put(id:string,c:Credential,expected:number,source:string|null=null,sourceRevision:number|null=null):Metadata{
  c=credential(c);const old=this.row(id),revision=old?.revision??0;if(revision!==expected)throw vaultError();
  this.purgeOutgoing(id);
  const body=seal(this.key,{...c,source,source_revision:sourceRevision},id);
  this.db.prepare('INSERT INTO entries VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body').run(id,revision+1,body);return this.get(id)!;
 }
 save(c:Credential,id:string=randomUUID(),expected=0):Metadata{return this.transaction(()=>{const old=this.get(id);return this.put(id,c,expected,old?.source??null,old?.source_revision??null);});}
 remove(id:string,expected:number):{id:string;deleted:true;revision:number}{return this.transaction(()=>this.erase(id,expected));}
 private erase(id:string,expected:number):{id:string;deleted:true;revision:number}{const old=this.row(id);if(!old?.body||old.revision!==expected)throw vaultError();this.purgeOutgoing(id);this.db.prepare('UPDATE entries SET revision=revision+1,body=NULL WHERE id=?').run(id);return {id,deleted:true,revision:expected+1};}
 // Runtime-only encrypted, revision-bound sessions. Never transferred when teaching.
 session(id:string):any{const row=this.db.prepare('SELECT body FROM sessions WHERE id=?').get(id) as any;if(!row)return undefined;const s=unseal(this.key,row.body,'session:'+id);if(s.revision!==this.revision(id)||s.expires<=Date.now())return undefined;return s;}
 saveSession(id:string,revision:number,value:any){this.transaction(()=>{if(!this.get(id)||this.revision(id)!==revision)throw vaultError();this.db.prepare('INSERT INTO sessions VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(id,seal(this.key,{...value,revision},'session:'+id));});}
 clearSession(id:string){this.db.prepare('DELETE FROM sessions WHERE id=?').run(id);}
 private purgeOutgoing(source:string){this.clearSession(source);for(const row of this.db.prepare('SELECT * FROM outgoing').all() as any[]){if(unseal(this.key,row.body,row.id).source_id===source)this.db.prepare('DELETE FROM outgoing WHERE id=?').run(row.id);}}
 private transaction<T>(fn:()=>T):T{this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 outgoing(id:string,build:()=>unknown):any{return this.transaction(()=>{const row=this.db.prepare('SELECT body FROM outgoing WHERE id=?').get(id) as any;if(row)return unseal(this.key,row.body,id);const v=build();this.db.prepare('INSERT INTO outgoing VALUES (?,?)').run(id,seal(this.key,v,id));return v;});}
 receive(peer:string,local:string,input:any,manager:boolean):unknown{
  if(!input||input.recipient!==local||input.sender!==peer||!['list','get','teach','delete'].includes(input.action))throw vaultError();
  if(input.action==='list'){if(!manager)throw new VaultDiagnostic('REMOTE_MANAGEMENT_NOT_AUTHORIZED');return {entries:this.list()};}
  if(input.action==='get'){if(!manager&&(typeof input.source_id!=='string'||input.id!==copiedID(peer,input.source_id)))throw new VaultDiagnostic('REMOTE_MANAGEMENT_NOT_AUTHORIZED');return {entry:this.get(input.id)??null,revision:this.revision(input.id)};}
  text(input.operation,256);const hash=createHmac('sha256',this.key).update('password-vault-operation-v1\0').update(JSON.stringify(input)).digest('hex'),op=peer+':'+input.operation;
  return this.transaction(()=>{
   const previous=this.db.prepare('SELECT * FROM operations WHERE id=?').get(op) as any;
   if(previous){if(previous.hash!==hash)throw vaultError();return JSON.parse(previous.receipt);}
   let result:unknown;
   if(input.action==='delete'){if(!manager)throw new VaultDiagnostic('REMOTE_MANAGEMENT_NOT_AUTHORIZED');result=this.erase(input.id,input.expected);}
   else {
    text(input.source_id,256);if(!Number.isSafeInteger(input.source_revision)||input.source_revision<1)throw vaultError();
    const id=copiedID(peer,input.source_id);if(input.id!==id&&!manager)throw new VaultDiagnostic('REMOTE_MANAGEMENT_NOT_AUTHORIZED');
    const source=peer+':'+input.source_id,old=this.get(input.id);
    if(old?.source===source&&input.source_revision<=(old.source_revision??0))throw vaultError();
    result={entry:this.put(text(input.id,256),credential(input.credential),input.expected,source,input.source_revision)};
   }
   this.db.prepare('INSERT INTO operations VALUES (?,?,?)').run(op,hash,JSON.stringify(result));return result;
  });
 }
}
export function copiedID(peer:string,id:string){return 'copy-'+digest([text(peer,128),text(id,256)]);}
