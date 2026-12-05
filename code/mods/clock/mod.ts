import type { Tools } from "../../app/tools.ts";

async function refresh(tools:Tools,event:"launch"|"new"):Promise<void>{
 if(!tools.enabled("clock")||(event==="new"&&tools.toolConfig("clock").refresh_on_new===false))return;
 // Lifecycle sampling is internal work, not a model tool call. Preserve the
 // same access lock without granting or fabricating a usage-skill load.
 const {withAccessLock}=await import('../../app/access.ts');
 const {execute}=await import('./tools/clock/clock.ts');
 const result=await withAccessLock(tools.root,true,()=>execute(tools,{}));if(!result.ok)throw Error(`Clock refresh failed: ${result.error}`);
}
export async function onLaunch(tools:Tools):Promise<void>{await refresh(tools,"launch");}
export async function onNewSession(tools:Tools):Promise<void>{await refresh(tools,"new");}
