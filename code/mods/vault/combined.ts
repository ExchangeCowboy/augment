import {vaultScopeEnabled} from './capability.ts';
import {readFileSync} from 'node:fs';
import type {Tools} from '../../app/tools.ts';
import type {Arguments,ToolSpec,ToolResult} from '../../app/types.ts';
import {selectActionFields} from '../../app/action-fields.ts';
import {matches,argumentIssues,argumentFeedback} from '../../app/tool-validation.ts';
import {executeLite} from './lite.ts';
/** One five-action interface; retained legacy operation switches are still denials. */
export async function executeCombined(tools:Tools,args:Arguments):Promise<ToolResult>{
 const spec=JSON.parse(readFileSync(new URL('./tools/vault/tool.json',import.meta.url),'utf8')) as ToolSpec;
 const invalid=(issues:string[]):ToolResult=>({ok:false,data:{code:'INVALID_ARGUMENTS',outcome:'not_applied'},error:argumentFeedback(spec,issues)});
 try{args=selectActionFields('vault',args,Object.keys((spec.parameters as any).properties));}catch{return invalid(['arguments: unknown action or field; choose the documented action and declared fields']);}
 if(!matches(args,spec.parameters as any))return invalid(argumentIssues(args,spec.parameters as any));
 const action=args.action as string;
 if(!vaultScopeEnabled(tools,'lite',action))return {ok:false,data:{code:'CAPABILITY_DISABLED',outcome:'not_applied'},error:'Selected vault scope or operation is disabled; no operation was executed. Preserve the owner choice; do not enable it automatically.'};
 const selected={...args};delete selected.action;
 return executeLite(tools,'vault-'+action,selected,spec);
}
