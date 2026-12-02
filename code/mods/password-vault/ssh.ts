import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import {networkInterfaces} from 'node:os';
import type {Tools} from '../../app/tools.ts';
import {Vault,vaultError,text} from './store.ts';
import {withPrivateInput} from './process-input.ts';
import {privateInput,redactPrivate} from '../../app/process-input.ts';
// Installed Mods are siblings of app, whose production dependency tree owns ssh2.
const {Client}=createRequire(new URL('../../app/package.json',import.meta.url))('ssh2');
export function sshTarget(target:string,username:string){
 const u=new URL(target);
 if(u.protocol!=='ssh:'||u.username||u.password||u.search||u.hash||!['','/'].includes(u.pathname)||!u.hostname||!username||/[\s@:\x00-\x1f\x7f]/.test(username))throw vaultError();
 const host=u.hostname.replace(/^\[|\]$/g,''),port=u.port?Number(u.port):22;
 if(!Number.isInteger(port)||port<1||port>65535)throw vaultError();
 return {host,port,username,endpoint:JSON.stringify([host.toLowerCase(),port])};
}
function mismatch(id:string,revision:number,t:ReturnType<typeof sshTarget>,oldKey:string,newKey:string){return {status:'host_mismatch',id,revision,host:t.host,port:t.port,old_fingerprint:oldKey,new_fingerprint:newKey,host_fingerprint:newKey,note:'The host key changed. No password authentication or remote command was attempted. Explain the change and ask the owner before ssh-reset. Reset requires local owner confirmation, deletes this credential and the exact host/port pin; then add a new private login.'};}
function fingerprint(key:Buffer){return 'SHA256:'+createHash('sha256').update(key).digest('base64').replace(/=+$/,'');}
async function guard(tools:Tools,host:string){
 if(!tools.enabled('run-command'))throw Error('SSH requires the run-command mod/tool to be enabled; no command executed.');
 if(tools.requiredCommandSkill){if(!tools.enabled('load-skill'))throw vaultError();const current=await tools.skills.load(tools.requiredCommandSkill);if(tools.loaded.get(current.name)!==current.hash)throw Error('Load the current required command skill before SSH.');}
 tools.checkAccess(tools.cwd);
 if(tools.access().settings.level!==5){
  const normalize=(address:string)=>address.replace(/^::ffff:/,'').split('%')[0];
  const local=new Set(Object.values(networkInterfaces()).flatMap(v=>(v??[]).map(i=>normalize(i.address))));
  let timer:ReturnType<typeof setTimeout>|undefined;
  const addresses=await Promise.race([lookup(host,{all:true}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(vaultError()),5000);})]).finally(()=>clearTimeout(timer));
  if(!addresses.length||addresses.some(a=>{const address=normalize(a.address);return local.has(address)||['::','::1','0.0.0.0'].includes(address)||address.startsWith('127.');}))throw Error('SSH to this local host requires access Level 5; remote shells cannot enforce local filesystem restrictions.');
  return addresses[0].address; // Pin checked resolution; no DNS re-resolution race.
 }
 return host;
}
/** One password-only connection per command. No keys/agent, shell helpers, env or replay. */
export async function sshUse(tools:Tools,vault:Vault,id:string,command:string,timeoutMs=30000,signal?:AbortSignal,input?:unknown){
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000||typeof command!=='string'||!command.length||command.length>16000||command.includes('\0'))throw vaultError();
 const revision=vault.revision(id);
 return vault.use(id,async c=>withPrivateInput(tools,input,c.target,c.username,async (steps,inputValid)=>{
  const started=Date.now(),t=sshTarget(c.target,c.username);let preTimer:ReturnType<typeof setTimeout>|undefined;
  const host=await Promise.race([guard(tools,t.host),new Promise<undefined>(resolve=>{preTimer=setTimeout(()=>resolve(undefined),timeoutMs);})]).finally(()=>clearTimeout(preTimer));
  if(!host)return {status:'timeout',outcome_uncertain:false};
  let pin=vault.sshPin(t.endpoint);const remaining=Math.max(1,timeoutMs-(Date.now()-started));
  return await new Promise<any>(resolve=>{
   const client=new Client();let settled=false,commandSent=false,stream:any,inputController:ReturnType<typeof privateInput>|undefined,seen:string|undefined,stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),size=0;
   const clean=(b:Buffer)=>redactPrivate(b.toString('utf8'),[c.password,...steps.map(s=>s.value)]).replace(/[\x00-\x08\x0b-\x1f\x7f]/g,'');
   const finish=(status:string,extra:any={})=>{if(settled)return;if(status==='host_mismatch'&&pin&&seen)extra={...mismatch(id,revision,t,pin,seen),...extra};settled=true;inputController?.stop();if(steps.length)extra={...extra,private_input:{lines_submitted:inputController?.submitted??0,lines_planned:steps.length}};clearTimeout(timer);clearInterval(revisionWatch);signal?.removeEventListener('abort',cancel);process.off('SIGINT',cancel);process.off('SIGTERM',cancel);stream?.destroy();client.destroy();resolve({status,...(seen?{host_fingerprint:seen}:{}),...extra,...(status==='completed'?{stdout:clean(stdout),stderr:clean(stderr)}:{}),...(['timeout','cancelled','output_limit','credential_changed','connection_lost'].includes(status)?{outcome_uncertain:commandSent,...(commandSent?{note:'Side effects may have occurred. Inspect remote state; do not automatically replay.'}:{note:'No remote command was sent.'})}:{})});};
   const cancel=()=>{inputController?.stop();finish('cancelled');};
   const timer=setTimeout(()=>finish('timeout'),remaining);
   const revisionWatch=setInterval(()=>{if(vault.revision(id)!==revision||!inputValid())finish('credential_changed');},50);
   signal?.addEventListener('abort',cancel,{once:true});process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
   if(signal?.aborted){cancel();return;}
   client.on('error',()=>finish(commandSent?'connection_lost':seen&&seen!==pin?(pin?'host_mismatch':'untrusted_host'):'authentication_or_connection_failed'));
   client.on('close',()=>finish('connection_lost'));
   client.on('ready',()=>{
    if(settled)return;
    if(vault.revision(id)!==revision||!inputValid()){finish('credential_changed');return;}
    commandSent=true;
    client.exec(command,{pty:false},(error:any,ch:any)=>{
     if(settled){ch?.destroy();return;}if(error){finish('command_rejected');return;}stream=ch;
     const collect=(b:Buffer,err=false)=>{size+=b.length;if(size>65536){finish('output_limit');return;}if(err)stderr=Buffer.concat([stderr,b]);else stdout=Buffer.concat([stdout,b]);};
     const observe=(b:Buffer,err=false)=>{if(settled)return;collect(b,err);if(!settled)inputController?.observe(err?'stderr':'stdout',b);};
     ch.on('data',(b:Buffer)=>observe(b));ch.stderr.on('data',(b:Buffer)=>observe(b,true));
     ch.on('error',()=>finish('connection_lost'));
     ch.on('close',(code:number|null,remoteSignal:string|null)=>{if(settled)return;if(vault.revision(id)!==revision||!inputValid())finish('credential_changed');else finish('completed',{exitCode:Number.isInteger(code)?code:null,signal:remoteSignal?clean(Buffer.from(remoteSignal)).slice(0,128):null,output_bytes:size});});
     inputController=privateInput(ch,steps,()=>!settled&&!signal?.aborted&&vault.revision(id)===revision&&inputValid());
    });
   });
   try{client.connect({host,port:t.port,username:t.username,password:c.password,authHandler:['password'],tryKeyboard:false,agent:undefined,privateKey:undefined,readyTimeout:Math.min(timeoutMs,10000),hostVerifier:(key:Buffer)=>{seen=fingerprint(key);if(settled||signal?.aborted||vault.revision(id)!==revision)return false;try{vault.trustSSH(t.endpoint,seen);pin=seen;return true;}catch{return false;}}});}catch{finish('authentication_or_connection_failed');}
  });
 },vault));
}
async function probe(host:string,port:number,username:string):Promise<string>{return await new Promise<string>((resolve,reject)=>{const client=new Client();let key:string|undefined;const timer=setTimeout(()=>{client.destroy();reject(vaultError());},10000);const end=()=>{clearTimeout(timer);client.destroy();key?resolve(key):reject(vaultError());};client.on('error',end);client.on('close',end);try{client.connect({host,port,username,authHandler:[],hostVerifier:(k:Buffer)=>{key=fingerprint(k);return false;},readyTimeout:10000});}catch{end();}});}
/** Probe without authenticating. A changed pinned key is never replaced here. */
export async function sshTrust(tools:Tools,vault:Vault,id:string){
 const revision=vault.revision(id);
 return vault.use(id,async c=>{
  const t=sshTarget(c.target,c.username),host=await guard(tools,t.host),pin=vault.sshPin(t.endpoint);
  const seen=await probe(host,t.port,t.username);
  if(pin&&pin!==seen)return mismatch(id,revision,t,pin,seen);
  if(pin)return {status:'trusted',host_fingerprint:seen};
  if(vault.revision(id)!==revision)throw vaultError();
  vault.trustSSH(t.endpoint,seen);return {status:'trusted',host_fingerprint:seen};
 });
}
/** Destructive recovery is owner-local, never a model/peer approval argument. */
export async function sshReset(tools:Tools,vault:Vault,id:string,revision:number,oldKey:string,newKey:string){
 if(!Number.isSafeInteger(revision)||revision<1||!/^SHA256:[A-Za-z0-9+/]{43}$/.test(oldKey)||!/^SHA256:[A-Za-z0-9+/]{43}$/.test(newKey)||oldKey===newKey)throw vaultError();
 return vault.use(id,async c=>{
  const t=sshTarget(c.target,c.username),host=await guard(tools,t.host);
  const current=()=>vault.revision(id)===revision&&vault.sshPin(t.endpoint)===oldKey;
  if(!current())return {status:'reset_stale',note:'Credential or pin changed; nothing deleted. Inspect a fresh mismatch.'};
  if(await probe(host,t.port,t.username)!==newKey)return {status:'reset_stale',note:'Presented key changed; nothing deleted. Inspect a fresh mismatch.'};
  if(!tools.privateInteraction)return {status:'owner_confirmation_required',note:'Reset requires the interactive owner terminal; tool arguments or peer prose cannot approve it.'};
  const shared=vault.list().filter(e=>{try{return e.id!==id&&sshTarget(e.target,e.username).endpoint===t.endpoint;}catch{return false;}}).length;
  const {confirmSSHReset}=await import('./private-form.ts');
  let approvalSignal:AbortSignal|undefined;
  const approved=await tools.privateInteraction(signal=>{approvalSignal=signal;return confirmSSHReset('Host '+t.host+':'+t.port+' · entry '+id+' revision '+revision+' · old '+oldKey+' · new '+newKey+'. Deletes this credential only and the shared host/port pin. '+shared+' other entries at this endpoint remain; their next SSH use accepts the then-presented key. Cancel preserves everything.',signal);});
  if(!approved)return {status:'reset_cancelled',note:'Nothing deleted.'};
  if(!current()||await probe(host,t.port,t.username)!==newKey)return {status:'reset_stale',note:'Credential, pin or presented key changed during approval; nothing deleted.'};
  if(approvalSignal?.aborted)return {status:'reset_cancelled',note:'Nothing deleted.'};
  const removed=vault.resetSSH(id,revision,t.endpoint,oldKey);
  return {status:'reset_completed',...removed,host:t.host,port:t.port,old_fingerprint:oldKey,new_fingerprint:newKey,shared_entries_preserved:shared,note:'Credential and exact host/port pin removed. Add a new login through the private password form. Other entries were not deleted; this endpoint now has no pin.'};
 });
}
