import type { Tools } from "../../app/tools.ts";

async function refresh(tools:Tools,event:"launch"|"new"):Promise<void>{
 if(!tools.enabled("clock")||(event==="new"&&tools.toolConfig("clock").refresh_on_new===false))return;
 const result=await tools.execute("clock",{});if(!result.ok)throw Error(`Clock refresh failed: ${result.error}`);
}
export async function onLaunch(tools:Tools):Promise<void>{await refresh(tools,"launch");}
export async function onNewSession(tools:Tools):Promise<void>{await refresh(tools,"new");}
