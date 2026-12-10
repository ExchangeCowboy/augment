import type {Arguments} from './types.ts';
/** Inert field selection only: never opens a store, imports a tool or grants access. */
export const actionFields:Record<string,Record<string,string[]>>={
 clock:{sample:[],resolve_zip:['zip'],save_user_timezone:['zip','timezone','confirmed']},
 remember:{search:['query'],more:['reference'],all:['reference','cursor'],correct:['reference','reverse'],forget:['reference','scope','receipt'],read:['view'],write:['view','revision','content','sources'],note:['note_state','content'],notes:[],workspace:[],checkpoint:['revision','workspace']},
 a2a:{inbox:['peer','taskId','limit','offset'],peers:[],discover:['peer'],send:['peer','messageId','text','contextId','taskId','requiredExtension','channel','publicText'],get:['peer','taskId'],cancel:['peer','taskId']},
 'teach-agent':{permit:['peer','id','paths','demonstration'],inspect:['peer','id','channel'],send:['peer','id','paths','requirements','channel'],status:['peer','id','channel']},
 'password-vault':{list:[],get:['id'],query:['query'],add:['title','target'],update:['id','revision','title','target'],delete:['id','revision'],'http-basic':['id','method','body'],'http-form':['id'],'http-login':['id'],'http-request':['id','path','method','body','fields'],'http-logout':['id'],'ssh-exec':['id','command','timeout_ms','private_input'],'ssh-trust':['id'],'ssh-reset':['id','revision','old_fingerprint','new_fingerprint'],teach:['id','peer','remote_id'],'remote-list':['peer'],'remote-get':['peer','remote_id'],'remote-delete':['peer','remote_id','revision']},
 vault:{add:['type','friendlyname','host','port'],find:['query','friendlyname','target','username'],delete:['reference'],'ssh-exec':['reference','command','timeout_ms','private_input'],'ssh-reset':['reference','old_fingerprint','new_fingerprint']},
};
export function selectActionFields(name:string,args:Arguments,declaredFields?:string[]):Arguments{
 if(!Object.hasOwn(actionFields,name))return args;
 const actions=actionFields[name],action=name==='clock'?(args.action??'sample'):args.action;
 if(typeof action!=='string'||!Object.hasOwn(actions,action))throw Error(`Unknown ${name} action.`);
 const declared=new Set(declaredFields??['action',...Object.values(actions).flat()]);
 if(Object.keys(args).some(key=>!declared.has(key)))throw Error(`Unknown ${name} argument.`);
 const selected=Object.fromEntries([['action',action],...actions[action].filter(key=>Object.hasOwn(args,key)).map(key=>[key,args[key]])]);
 if(name==='vault'&&declaredFields){
  const required:Record<string,string[]>={find:[],add:['type','friendlyname'],delete:['reference'],'ssh-exec':['reference','command'],'ssh-reset':['reference','old_fingerprint','new_fingerprint']};
  for(const key of required[action]??[])if(!Object.hasOwn(selected,key)||selected[key]===null)throw Error('Required active vault field: '+key+'. Use the selected action schema; no operation executed.');
 }
 return selected;
}
