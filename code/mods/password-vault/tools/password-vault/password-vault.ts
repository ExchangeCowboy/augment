import {selectActionFields} from '../../../../app/action-fields.ts';
import type {Tools} from '../../../../app/tools.ts';
import type {Arguments} from '../../../../app/types.ts';
import {Vault,text,vaultError} from '../../store.ts';
import {readFileSync} from 'node:fs';
import {argumentIssues,argumentFeedback} from '../../../../app/tool-validation.ts';
import type {ToolSpec} from '../../../../app/types.ts';
import {VaultDiagnostic,diagnosticResult} from '../../diagnostics.ts';
import {httpDiagnostic} from '../../http-transport.ts';
export async function execute(tools:Tools,args:Arguments){
 try{args=selectActionFields('password-vault',args);}catch{return diagnosticResult(new VaultDiagnostic('INVALID_ARGUMENTS'))!;}
 const spec=JSON.parse(readFileSync(new URL('./tool.json',import.meta.url),'utf8')) as ToolSpec;
 const issues=argumentIssues(args,spec.parameters as Record<string,any>);
 if(issues.length)return {ok:false,data:{code:'INVALID_ARGUMENTS',outcome:'not_applied'},error:argumentFeedback(spec,issues)};
 let vault:Vault|undefined,mutationStarted=false;
 try {
  const action=text(args.action,40);
  const allowed:Record<string,string[]>={list:[],get:['id'],query:['query'],add:['title','target'],update:['id','revision','title','target'],delete:['id','revision'],'http-basic':['id','method','body'],'http-form':['id'],'http-login':['id'],'http-request':['id','path','method','body','fields'],'http-logout':['id'],'ssh-exec':['id','command','timeout_ms','private_input'],'ssh-trust':['id'],'ssh-reset':['id','revision','old_fingerprint','new_fingerprint'],teach:['id','peer','remote_id'],'remote-list':['peer'],'remote-get':['peer','remote_id'],'remote-delete':['peer','remote_id','revision']};
  const required:Record<string,string[]>={list:[],get:['id'],query:['query'],add:['title','target'],update:['id','revision'],delete:['id','revision'],'http-basic':['id'],'http-form':['id'],'http-login':['id'],'http-request':['id','path'],'http-logout':['id'],'ssh-exec':['id','command'],'ssh-trust':['id'],'ssh-reset':['id','revision','old_fingerprint','new_fingerprint'],teach:['id','peer'],'remote-list':['peer'],'remote-get':['peer','remote_id'],'remote-delete':['peer','remote_id','revision']};
  if(!Object.hasOwn(allowed,action))throw new VaultDiagnostic('INVALID_ARGUMENTS');
  for(const key of Object.keys(args))if(key!=='action'&&!allowed[action].includes(key))issues.push('arguments.'+key+': unsupported for this action');
  for(const key of required[action])if(args[key]===undefined)issues.push('arguments.'+key+': required for this action');
  const maximum:Record<string,number>={id:256,title:200,target:2048,query:2048,peer:128,remote_id:256,path:2048,command:16000,body:64000,old_fingerprint:64,new_fingerprint:64};
  for(const [key,max]of Object.entries(maximum))if(args[key]!==undefined&&(typeof args[key]!=='string'||!(args[key] as string).length||(args[key] as string).length>max||(key==='command'?(args[key] as string).includes('\0'):/[\x00-\x1f\x7f]/.test(args[key] as string))))issues.push('arguments.'+key+': expected nonempty bounded text without control characters');
  if(args.revision!==undefined&&(!Number.isSafeInteger(args.revision)||Number(args.revision)<1))issues.push('arguments.revision: expected a positive current revision');
  if(action==='ssh-reset'&&(!/^SHA256:[A-Za-z0-9+/]{43}$/.test(String(args.old_fingerprint))||!/^SHA256:[A-Za-z0-9+/]{43}$/.test(String(args.new_fingerprint))||args.old_fingerprint===args.new_fingerprint))issues.push('arguments: copy distinct old_fingerprint/new_fingerprint from the actual mismatch');
  if(issues.length)return {ok:false,data:{code:'INVALID_ARGUMENTS',outcome:'not_applied'},error:argumentFeedback(spec,issues)};
  if((action==='add'||action==='update')&&!tools.privateInteraction)throw new VaultDiagnostic('PRIVATE_ENTRY_UNAVAILABLE');
  if(action.startsWith('remote-')||action==='teach'){mutationStarted=action==='teach'||action==='remote-delete';
   const {remote}=await import('../../transport.ts');
   return {ok:true,data:await remote(tools,text(args.peer,128),action==='teach'?'teach':action==='remote-list'?'list':action==='remote-get'?'get':'delete',args.remote_id===undefined?undefined:text(args.remote_id,256),action==='teach'?text(args.id,256):undefined,process.env,args.revision as number|undefined)};
  }
  vault=new Vault(tools.root);
  if(action==='list')return {ok:true,data:{entries:vault.list()}};
  if(action==='query'){const q=text(args.query).toLowerCase();return {ok:true,data:{entries:vault.list().filter(e=>[e.title,e.target,e.username].some(x=>x.toLowerCase().includes(q)))}};}
  const id=action==='add'?undefined:text(args.id,256),old=id?vault.get(id):undefined;
  if(action!=='add'&&!old)throw vaultError();
  if(action==='get')return {ok:true,data:{entry:old}};
  if(action==='delete'){if(args.revision!==old!.revision)return {ok:false,data:{code:'REVISION_CONFLICT',outcome:'not_applied'},error:'Selected revision changed. Inspect the current reference with the owner; do not silently refresh or replay.'};mutationStarted=true;return {ok:true,data:vault.remove(id!,old!.revision)};}
  if(action==='ssh-exec'||action==='ssh-trust'){mutationStarted=true;const {sshUse,sshTrust}=await import('../../ssh.ts');const data=action==='ssh-trust'?await sshTrust(tools,vault,id!):await sshUse(tools,vault,id!,args.command as string,args.timeout_ms as number|undefined,tools.turnSignal,args.private_input);return {ok:data.status==='trusted'||data.status==='completed'&&data.exitCode===0,data};}
  if(action==='ssh-reset'){mutationStarted=true;const {sshReset}=await import('../../ssh.ts');const data=await sshReset(tools,vault,id!,args.revision as number,text(args.old_fingerprint,64),text(args.new_fingerprint,64));return {ok:data.status==='reset_completed',data};}
  if(action.startsWith('http-'))mutationStarted=true;
  if(action==='http-logout'){vault.clearSession(id!);return {ok:true,data:{session_ready:false,local_session_removed:true}};}
  if(action==='http-login'){const {httpLogin}=await import('../../http.ts');return {ok:true,data:await httpLogin(vault,id!)};}
  if(action==='http-request'){const {httpRequest}=await import('../../http.ts');return {ok:true,data:await httpRequest(vault,id!,text(args.path),args.method===undefined?'GET':text(args.method,10),args.body===undefined?undefined:text(args.body,64000),args.fields===undefined?[]:args.fields as string[])};}
  if(action==='http-basic'||action==='http-form'){const {httpUse}=await import('../../http.ts');return {ok:true,data:await httpUse(vault,id!,action==='http-basic'?'basic':'form',action==='http-form'?'POST':args.method===undefined?'GET':text(args.method,10),args.body===undefined?undefined:text(args.body,64000))};}
  if(action==='add'||action==='update'){
   if(action==='update'&&args.revision!==old!.revision)throw vaultError();

   const title=args.title===undefined&&old?old.title:text(args.title,200),target=args.target===undefined&&old?old.target:text(args.target);
   const {privateForm}=await import('../../private-form.ts');
   const value=await tools.privateInteraction!(signal=>privateForm(title,target,signal));
   if(!value)throw new VaultDiagnostic('CANCELLED');
   mutationStarted=true;
   return {ok:true,data:{entry:vault.save({...value,title,target},id,old?.revision??0)}};
  }
  throw vaultError();
 }catch(error){const known=diagnosticResult(error);if(known)return known;if((error as any)?.code==='PRIVATE_INPUT_REJECTED')return {ok:false,data:{code:'PRIVATE_INPUT_REJECTED',outcome:'not_applied'},error:'Private input reference, destination, revision or channel rejected before process launch; no command executed.'};const diagnostic=httpDiagnostic(error);if(diagnostic)return {ok:false,code:diagnostic.code,error:diagnostic.message};return {ok:false,data:{code:'VAULT_UNAVAILABLE',outcome:mutationStarted?'unknown':'not_applied'},error:vaultError().message+(mutationStarted?' Effects are uncertain; inspect state before retrying.':'')};}finally{vault?.close();}
}
