import {randomBytes,scrypt as derive,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {mkdir,open,lstat,writeFile,unlink,chmod} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import type {IncomingMessage} from 'node:http';
import {commitConfiguration} from '../config-transaction.ts';
const scrypt=promisify(derive);
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
async function privateRead(file:string):Promise<string>{
 const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const info=await handle.stat();if(!info.isFile()||info.nlink!==1||(info.mode&0o777)!==0o600||(process.getuid&&info.uid!==process.getuid()))throw Error('Web UI credential file must be owner-only mode 600');if(info.size>4096)throw Error('Invalid Web UI credential size');return await handle.readFile('utf8');}finally{await handle.close();}
}
/** Durable hashed owner sessions, bounded absolute expiry; no raw cookie is stored. */
export async function ownerAuth(configDirectory:string,lifetimeSeconds:number){
 const directory=join(configDirectory,'webui-auth');await mkdir(directory,{recursive:true,mode:0o700});
 const info=await lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o777)!==0o700||(process.getuid&&info.uid!==process.getuid()))throw Error('Web UI auth directory must be owner-only mode 700');
 const passwordFile=join(directory,'initial-password'),credentialFile=join(directory,'credential.json');
 let stored:string;
 try{stored=await privateRead(credentialFile);}catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
  try{await writeFile(passwordFile,randomBytes(24).toString('base64url')+'\n',{flag:'wx',mode:0o600});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  const password=(await privateRead(passwordFile)).trim();if(!/^[A-Za-z0-9_-]{32}$/.test(password))throw Error('Invalid initial password file');
  const salt=randomBytes(16).toString('hex'),hash=(await scrypt(password,salt,64) as Buffer).toString('hex');
  try{await writeFile(credentialFile,JSON.stringify({version:1,salt,hash})+'\n',{flag:'wx',mode:0o600});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  stored=await privateRead(credentialFile);
 }
 try{await privateRead(passwordFile);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 let credential=JSON.parse(stored);
 if(credential.version!==1||typeof credential.salt!=='string'||! /^[a-f0-9]{32}$/.test(credential.salt)||typeof credential.hash!=='string'||! /^[a-f0-9]{128}$/.test(credential.hash))throw Error('Invalid Web UI credential record');
 const sessionFile=join(directory,'sessions.db');
 try{const h=await open(sessionFile,constants.O_CREAT|constants.O_EXCL|constants.O_WRONLY,0o600);await h.close();}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
 const si=await lstat(sessionFile);if(!si.isFile()||si.isSymbolicLink()||si.nlink!==1||(si.mode&0o777)!==0o600||(process.getuid&&si.uid!==process.getuid()))throw Error('Web UI session file must be owner-only mode 600');
 const db=new DatabaseSync(sessionFile);db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL, credential TEXT NOT NULL)');
 // No WAL sidecars containing bearer material; only digests and expiry are durable.
 await chmod(sessionFile,0o600);
 let fingerprint=digest(credential.hash),closed=false,changing=false;
 const attempts=new Map<string,{start:number;count:number}>();let globalStart=Date.now(),globalCount=0,inflight=0;
 const token=(req:IncomingMessage)=>{
  const values=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('augment_owner='));
  if(values.length!==1)return '';const value=values[0].slice('augment_owner='.length);return /^[A-Za-z0-9_-]{43}$/.test(value)?value:'';
 };
 const prune=()=>{db.prepare('DELETE FROM sessions WHERE expires <= ? OR credential != ?').run(Date.now(),fingerprint);const now=Date.now();for(const [key,item]of attempts)if(now-item.start>=60000)attempts.delete(key);};
 // Authentication is a validity read, never session housekeeping: a backup's
 // rollback-journal reader must not turn a valid GET into a blocked DELETE.
 // Expiry/fingerprint are checked below; bounded cleanup stays on login/issuance.
 const authenticated=(req:IncomingMessage)=>{if(closed)return false;return !!db.prepare('SELECT hash FROM sessions WHERE hash=? AND expires>? AND credential=?').get(digest(token(req)),Date.now(),fingerprint);};
 const issueSession=()=>{
  if(closed||changing)throw Error('Authentication unavailable');
  prune();db.exec('BEGIN IMMEDIATE');try{
   db.exec('DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions ORDER BY expires DESC LIMIT -1 OFFSET 31)');
   const value=randomBytes(32).toString('base64url');db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(value),Date.now()+lifetimeSeconds*1000,fingerprint);db.exec('COMMIT');
   return `augment_owner=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${lifetimeSeconds}`;
  }catch(error){db.exec('ROLLBACK');throw error;}
 };
 return {passwordFile,authenticated,issueSession,
  revokeSessions(){db.exec('DELETE FROM sessions');attempts.clear();globalCount=0;globalStart=Date.now();},
  allowAttempt(req:IncomingMessage){
   prune();const now=Date.now();if(now-globalStart>=60000){globalStart=now;globalCount=0;}
   const key=req.socket.remoteAddress??'unknown';let item=attempts.get(key);
   if(!item){if(attempts.size>=128)return false;item={start:now,count:0};attempts.set(key,item);}
   item.count++;globalCount++;return item.count<=5&&globalCount<=30&&inflight<2;
  },
  async login(password:string){
   if(inflight>=2||changing||closed)return undefined;
   const before=fingerprint;inflight++;try{
    const actual=await scrypt(password,credential.salt,64) as Buffer;
    if(before!==fingerprint||changing||!timingSafeEqual(actual,Buffer.from(credential.hash,'hex')))return undefined;
    return issueSession();
   }finally{inflight--;}
  },
  async changePassword(req:IncomingMessage,current:string,next:string,reset=false){
   if(changing||closed||!authenticated(req))throw Error('Sign in required or password change already pending');
   if(typeof current!=='string'||current.length>256||typeof next!=='string'||next.length<12||next.length>256||/[\u0000-\u001f\u007f]/.test(next))throw Error('New password must contain 12–256 characters without control characters');
   changing=true;try{
    const actual=await scrypt(current,credential.salt,64) as Buffer;
    if((!reset&&!timingSafeEqual(actual,Buffer.from(credential.hash,'hex')))||!authenticated(req))throw Error('Current password did not match');
    const salt=randomBytes(16).toString('hex'),hash=(await scrypt(next,salt,64) as Buffer).toString('hex');
    const nextCredential={version:1,salt,hash},nextBytes=JSON.stringify(nextCredential)+'\n',nextFingerprint=digest(hash),before=stored;
    await commitConfiguration([{path:credentialFile,before,content:nextBytes}],directory);
    // A crash after credential rename invalidates ALL old fingerprints on restart.
    // Handled session-store failures restore the old credential through the same
    // compare-before-write transaction; no response ever includes credential bytes.
    try{db.exec('BEGIN IMMEDIATE');try{db.prepare('DELETE FROM sessions WHERE hash != ?').run(digest(token(req)));db.prepare('UPDATE sessions SET credential=? WHERE hash=?').run(nextFingerprint,digest(token(req)));db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}}
    catch(error){await commitConfiguration([{path:credentialFile,before:nextBytes,content:before}],directory);throw error;}
    credential=nextCredential;fingerprint=nextFingerprint;stored=nextBytes;
    // Removing an optional bootstrap copy is housekeeping, not a second password
    // transaction. Its failure must not misreport the committed password change.
    await unlink(passwordFile).catch(()=>{});
   }finally{changing=false;}
  },
  logout(req:IncomingMessage){db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(token(req)));return 'augment_owner=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';},
  close(){if(!closed){closed=true;attempts.clear();db.close();}},
 };
}
