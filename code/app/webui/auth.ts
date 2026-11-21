import {randomBytes,scrypt as derive,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {mkdir,open,lstat,writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import type {IncomingMessage} from 'node:http';
const scrypt=promisify(derive);
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
async function privateRead(file:string):Promise<string>{
 const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const info=await handle.stat();if(!info.isFile()||info.nlink!==1||(info.mode&0o777)!==0o600||(process.getuid&&info.uid!==process.getuid()))throw Error('Web UI credential file must be owner-only mode 600');if(info.size>4096)throw Error('Invalid Web UI credential size');return await handle.readFile('utf8');}finally{await handle.close();}
}
/** Single owner, restart-revoked sessions; no credential reaches a model or HTTP response. */
export async function ownerAuth(configDirectory:string,lifetimeSeconds:number){
 const directory=join(configDirectory,'webui-auth');await mkdir(directory,{recursive:true,mode:0o700});
 const info=await lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||(info.mode&0o777)!==0o700||(process.getuid&&info.uid!==process.getuid()))throw Error('Web UI auth directory must be owner-only mode 700');
 const passwordFile=join(directory,'initial-password'),credentialFile=join(directory,'credential.json');
 let stored:string;
 try{stored=await privateRead(credentialFile);}catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
  // Create-only even if startup is repeated or interrupted. Never log plaintext.
  try{await writeFile(passwordFile,randomBytes(24).toString('base64url')+'\n',{flag:'wx',mode:0o600});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  const password=(await privateRead(passwordFile)).trim();if(!/^[A-Za-z0-9_-]{32}$/.test(password))throw Error('Invalid initial password file');
  const salt=randomBytes(16).toString('hex'),hash=(await scrypt(password,salt,64) as Buffer).toString('hex');
  const record=JSON.stringify({version:1,salt,hash});
  try{await writeFile(credentialFile,record+'\n',{flag:'wx',mode:0o600});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
  stored=await privateRead(credentialFile);
 }
 // The owner may remove the initial plaintext after saving it to the vault;
 // while retained it must stay protected, including on subsequent startups.
 try{await privateRead(passwordFile);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 const credential=JSON.parse(stored);
 if(credential.version!==1||typeof credential.salt!=='string'||! /^[a-f0-9]{32}$/.test(credential.salt)||typeof credential.hash!=='string'||! /^[a-f0-9]{128}$/.test(credential.hash))throw Error('Invalid Web UI credential record');
 const sessions=new Map<string,number>(),attempts=new Map<string,{start:number;count:number}>();let globalStart=Date.now(),globalCount=0,inflight=0;
 const token=(req:IncomingMessage)=>{
  const values=(req.headers.cookie??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith('augment_owner='));
  if(values.length!==1)return '';const value=values[0].slice('augment_owner='.length);return /^[A-Za-z0-9_-]{43}$/.test(value)?value:'';
 };
 const prune=()=>{const now=Date.now();for(const [key,expiry]of sessions)if(expiry<=now)sessions.delete(key);for(const [key,item]of attempts)if(now-item.start>=60000)attempts.delete(key);};
 return {passwordFile,
  authenticated(req:IncomingMessage){prune();return (sessions.get(digest(token(req)))??0)>Date.now();},
  allowAttempt(req:IncomingMessage){
   prune();const now=Date.now();if(now-globalStart>=60000){globalStart=now;globalCount=0;}
   const key=req.socket.remoteAddress??'unknown';let item=attempts.get(key);
   if(!item){if(attempts.size>=128)return false;item={start:now,count:0};attempts.set(key,item);}
   item.count++;globalCount++;return item.count<=5&&globalCount<=30&&inflight<2;
  },
  async login(password:string){
   if(inflight>=2)return undefined;
   inflight++;try{
    const actual=await scrypt(password,credential.salt,64) as Buffer;
    if(!timingSafeEqual(actual,Buffer.from(credential.hash,'hex')))return undefined;
    prune();if(sessions.size>=32)sessions.delete(sessions.keys().next().value!);
    const value=randomBytes(32).toString('base64url');sessions.set(digest(value),Date.now()+lifetimeSeconds*1000);
    return `augment_owner=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${lifetimeSeconds}`;
   }finally{inflight--;}
  },
  logout(req:IncomingMessage){sessions.delete(digest(token(req)));return 'augment_owner=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';},
  close(){sessions.clear();attempts.clear();},
 };
}
