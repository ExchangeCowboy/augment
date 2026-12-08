import {vaultScopeEnabled,legacyVaultSettings} from './capability.ts';
import {readFileSync} from 'node:fs';
import type {Tools} from '../../app/tools.ts';
import type {Arguments,ToolSpec,ToolResult} from '../../app/types.ts';
import {selectActionFields} from '../../app/action-fields.ts';
import {matches,argumentIssues,argumentFeedback} from '../../app/tool-validation.ts';
import {executeLite} from '../password-vault-lite/lite.ts';
import {execute as executeFull} from './full.ts';
/** One advertised interface; saved mode and legacy action switches remain authorization boundaries. */
export async function executeCombined(tools:Tools,args:Arguments,mode:'full'|'lite'):Promise<ToolResult>{
 const mod=mode==='lite'?'password-vault-lite':'password-vault';
 const spec=JSON.parse(readFileSync(new URL('../'+mod+'/tools/vault/tool.json',import.meta.url),'utf8')) as ToolSpec;
 const invalid=(issues:string[]):ToolResult=>({ok:false,data:{code:'INVALID_ARGUMENTS',outcome:'not_applied'},error:argumentFeedback(spec,issues)});
 try{args=selectActionFields('vault',args,Object.keys((spec.parameters as any).properties));}catch{return invalid(['arguments: unknown action or field; choose the documented action and declared fields']);}
 if(!matches(args,spec.parameters as any))return invalid(argumentIssues(args,spec.parameters as any));
 const action=args.action as string;
 const denied=():ToolResult=>({ok:false,data:{code:'CAPABILITY_DISABLED',outcome:'not_applied'},error:'Selected vault scope or operation is disabled; no operation was executed. Preserve the owner choice; do not enable it automatically.'});
 if(!vaultScopeEnabled(tools,mode,action))return denied();
 const legacy=mode==='lite'||action==='find'?'vault-'+action:'password-vault';
 if(action==='find'&&legacyVaultSettings(tools,legacy).enabled!==true)return denied();
 if(mode==='lite'||action==='find'){
  const selected={...args};delete selected.action;
  return executeLite(tools,legacy,selected,spec);
 }
 return executeFull(tools,args,spec);
}
