import {readFileSync} from 'node:fs';
import {isIP} from 'node:net';
import type {Tools} from '../../app/tools.ts';
import type {Arguments,ToolSpec,ToolResult} from '../../app/types.ts';
import {argumentIssues,argumentFeedback} from '../../app/tool-validation.ts';
import {diagnosticResult} from '../password-vault/diagnostics.ts';
import {Vault} from '../password-vault/store.ts';
const reference=(e:{id:string;revision:number})=>({id:e.id,revision:e.revision});
export async function executeLite(tools:Tools,name:string,args:Arguments):Promise<ToolResult>{
 const spec=JSON.parse(readFileSync(new URL('./tools/'+name+'/tool.json',import.meta.url),'utf8')) as ToolSpec;
 const issues=argumentIssues(args,spec.parameters as Record<string,any>);
 let target:string|undefined;
 if(name==='vault-add'&&!issues.length&&args.type==='local'){
  if(args.host!==undefined||args.port!==undefined)issues.push('arguments: local entry has no host or port');else target='process://local';
 }
 if(name==='vault-add'&&!issues.length&&args.type==='ssh'){
  const host=args.host as string;
  // Explicit host, not a URL, userinfo, path or guessed protocol. IPv6 is bare.
  if(typeof host!=='string'||!Number.isInteger(args.port)||Number(args.port)<1||Number(args.port)>65535)issues.push('arguments: SSH requires bare host and port from 1 to 65535');
  else if(!(isIP(host)||host.length<=253&&host.split('.').every(label=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label))))issues.push('arguments.host: expected bare IP address or DNS hostname, no scheme/userinfo/path');
  else target='ssh://'+(isIP(host)===6?'['+host+']':host)+':'+args.port;
 }
 if(name==='vault-ssh-reset')for(const key of ['old_fingerprint','new_fingerprint'])if(typeof args[key]==='string'&&!/^SHA256:[A-Za-z0-9+/]{43}$/.test(args[key] as string))issues.push('arguments.'+key+': expected SHA256 fingerprint copied from mismatch');
 if(name==='vault-ssh-reset'&&args.old_fingerprint===args.new_fingerprint)issues.push('arguments.new_fingerprint: must differ from old_fingerprint; copy both from the mismatch');
 if(issues.length)return {ok:false,data:{code:'INVALID_ARGUMENTS',outcome:'not_applied'},error:argumentFeedback(spec,issues)};
 const fail=(code:string,message:string,outcome='not_applied'):ToolResult=>({ok:false,data:{code,outcome},error:message+' '+(outcome==='not_applied'?'This call made no change. ':'Effects are uncertain; inspect state and do not replay. ')+'Correct syntax: '+JSON.stringify(spec.parameters)+'. '+spec.description});
 let vault:Vault|undefined,mutationStarted=false;
 try{
  if(name==='vault-add'&&!tools.privateInteraction)return fail('PRIVATE_ENTRY_UNAVAILABLE','Use an interactive owner terminal for private entry; never put credentials in chat.');
  vault=new Vault(tools.root);
  if(name==='vault-find'){
   const entries=vault.list().filter(e=>(args.query===undefined||[e.title,e.target,e.username].some(v=>v.toLowerCase().includes((args.query as string).toLowerCase())))&&(args.friendlyname===undefined||e.title===args.friendlyname)&&(args.target===undefined||e.target===args.target)&&(args.username===undefined||e.username===args.username));
   entries.sort((a,b)=>{for(const key of ['title','target','username','id'] as const){if(a[key]<b[key])return -1;if(a[key]>b[key])return 1;}return 0;});
   return {ok:true,data:{status:entries.length===0?'none':entries.length===1?'one':'many',total:entries.length,entries:entries.map(e=>({...e,reference:reference(e)}))}};
  }
  if(name==='vault-add'){
   const {privateForm}=await import('../password-vault/private-form.ts');
   const title=args.friendlyname as string,value=await tools.privateInteraction!(signal=>privateForm(title,target!,signal));
   if(!value)return fail('CANCELLED','Private entry cancelled; nothing saved.');
   mutationStarted=true;
   const saved=vault.save({...value,title,target:target!}),entry=vault.get(saved.id);
   if(!entry||entry.revision!==saved.revision)return fail('READBACK_UNCERTAIN','Saved login readback was not confirmed.','unknown');
   return {ok:true,data:{entry,reference:reference(entry),verified:true}};
  }
  const ref=args.reference as {id:string;revision:number},old=vault.get(ref.id);
  if(!old)return fail('NOT_FOUND','Exact selected ID is absent; find and inspect before selecting again.');
  if(old.revision!==ref.revision)return fail('REVISION_CONFLICT','Selected login changed; ask the owner and inspect it, do not silently refresh the reference.');
  if(name==='vault-delete'){
   mutationStarted=true;const receipt=vault.remove(ref.id,ref.revision);
   if(vault.get(ref.id)||vault.revision(ref.id)!==receipt.revision)return fail('READBACK_UNCERTAIN','Exact deletion tombstone not confirmed.','unknown');
   return {ok:true,data:{...receipt,reference:ref,verified:true,outcome:'applied'}};
  }
  const {sshUse,sshReset}=await import('../password-vault/ssh.ts');
  if(vault.revision(ref.id)!==ref.revision)return fail('REVISION_CONFLICT','Selected login changed during consumer loading; ask the owner and inspect before selecting again.');
  mutationStarted=true;
  const data=name==='vault-ssh-exec'?await sshUse(tools,vault,ref.id,args.command as string,args.timeout_ms as number|undefined,tools.turnSignal,args.private_input):await sshReset(tools,vault,ref.id,ref.revision,args.old_fingerprint as string,args.new_fingerprint as string);
  if(data.status==='reset_completed'&&(vault.get(ref.id)||vault.revision(ref.id)!==data.revision||vault.sshPin(JSON.stringify([data.host.toLowerCase(),data.port]))!==undefined))return fail('READBACK_UNCERTAIN','Exact reset deletion/pin readback not confirmed.','unknown');
  const ok=data.status==='reset_completed'||data.status==='completed'&&data.exitCode===0;
  const outcome=data.status==='reset_completed'||data.status==='completed'?'applied':['host_mismatch','reset_stale','reset_cancelled','owner_confirmation_required'].includes(data.status)?'not_applied':'unknown';
  return {ok,data:{...data,outcome,...(data.status==='reset_completed'?{verified:true}:{})},...(!ok?{error:'SSH status: '+data.status+'. '+(outcome==='unknown'?'Effects uncertain; inspect remote state, do not replay. ':outcome==='not_applied'?'This call made no change. Inspect returned status and existing access/skill/host-pin settings before correcting. ':'The command ran; inspect its exit status and output before any new operation. ')+'Correct syntax: '+JSON.stringify(spec.parameters)+'. '+spec.description}:{})};
 }catch(error){const known=diagnosticResult(error);if(known)return known;if((error as any)?.code==='PRIVATE_INPUT_REJECTED')return fail('PRIVATE_INPUT_REJECTED','Private input reference, destination, revision or channel rejected before process launch.');return fail('VAULT_UNAVAILABLE','Vault or credential consumer rejected/unavailable; no secret was returned.',mutationStarted?'unknown':'not_applied');}finally{vault?.close();}
}
