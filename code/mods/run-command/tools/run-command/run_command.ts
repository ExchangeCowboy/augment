import type {Tools} from '../../../../app/tools.ts';
import type {Arguments,ToolResult} from '../../../../app/types.ts';
import {runCommand} from './run-command.ts';

import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export async function execute(tools:Tools,args:Arguments):Promise<ToolResult>{
 if(Object.keys(args).some(k=>!['command','goal','timeout_ms','private_input','background','operation','job_id'].includes(k)))throw Error('Unknown Run Command argument.');
 if(args.operation!==undefined||args.job_id!==undefined){
  const {processStatus}=await import('../../../../app/managed-process.ts');
  if(!['status','cancel'].includes(String(args.operation))||typeof args.job_id!=='string'||Object.keys(args).some(k=>!['operation','job_id'].includes(k)))throw Error('Use operation status/cancel with exact job_id only.');
  return {ok:true,data:processStatus(tools,args.job_id,args.operation==='cancel')};
 }
 if(typeof args.command!=='string'||!args.command.trim()||args.command.length>16000)throw Error('Expected a nonempty command of at most 16,000 characters.');
 if(args.goal!==undefined&&(typeof args.goal!=='string'||!args.goal.trim()))throw Error('Expected plain-text goal.');
 if(args.background!==undefined&&typeof args.background!=='boolean')throw Error('background must be true or false.');
 const timeout=args.timeout_ms;
 if(timeout!==undefined&&(typeof timeout!=='number'||!Number.isInteger(timeout)||timeout<1||timeout>2147483647))throw Error('timeout_ms must be an integer from 1 to 2147483647.');
 const command=args.command;
 // A deliberately small native CLI form, not a shell parser. Other commands keep
 // the normal policy-enforced shell. No model-controlled argv, environment or root.
 const backup=/^\s*augment\s+backup(?:\s+(?:'([^']*)'|"([^"$`\\]*)"|([^\s'"`$\\;&|<>()]+)))?\s*$/.exec(command);
 if(args.background===true||backup){
  const {startProcess}=await import('../../../../app/managed-process.ts');
  const checkBackupAccess=backup?(await import('../../../../app/backup.ts')).checkBackupAccess:undefined;
  if(args.private_input!==undefined)throw Error('Private stdin is foreground-only; no credential is retained in a managed job.');
  const location=backup?(backup[1]??backup[2]??backup[3]):undefined;
  const destination=location===undefined?undefined:resolve(tools.cwd,location);
  checkBackupAccess?.(tools.root,destination);
  const invocation=()=>{
   if(backup){
    checkBackupAccess!(tools.root,destination);
    return {executable:process.execPath,args:[fileURLToPath(new URL('../../../../app/cli.ts',import.meta.url)),'backup',...(destination?[destination]:[])],env:{PATH:'/usr/bin:/bin',HOME:process.env.HOME??tools.root,LANG:process.env.LANG??'C.UTF-8',PYTHONDONTWRITEBYTECODE:'1',AUGMENT_DATA_DIR:tools.root}};
   }
   return tools.access().shell(command,tools.cwd);
  };
  const job=await startProcess(tools,invocation,timeout as number??(backup?300000:30000),!!backup&&tools.turnActive);
  return {ok:true,data:{...job,note:'Accepted tracked process, not completed. Use Run Command operation=status and exact job_id. Progress and terminal outcome are runtime events; uncertain outcomes must not be replayed.'}};
 }
 if(args.private_input!==undefined){
  const {withPrivateInput}=await import('../../../vault/process-input.ts');
  return withPrivateInput(tools,args.private_input,'process://local',undefined,(steps,valid)=>runCommand(command,tools.cwd,timeout as number|undefined,tools.access(),tools.turnSignal,steps,valid));
 }
 return runCommand(command,tools.cwd,timeout as number|undefined,tools.access(),tools.turnSignal);
}
