import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexServer } from './codex-server.ts';
import { findCodex } from './codex-path.ts';

export type CodexModel = { model: string; isDefault: boolean };
/** Use the installed runtime catalog, never a guessed or separately maintained list. */
export async function readCodexModels(request:(method:string,params:unknown,timeout:number)=>Promise<any>):Promise<CodexModel[]> {
  const models=new Map<string,CodexModel>(),seen=new Set<string>();let cursor:string|undefined;
  do {
    const page=await request('model/list',{modelProvider:'openai',includeHidden:false,limit:100,...(cursor?{cursor}:{})},10000);
    if(!Array.isArray(page?.data))throw Error('Codex model catalog unavailable.');
    for(const row of page.data)if(row?.hidden!==true && typeof row?.model==='string' && row.model.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(row.model))models.set(row.model,{model:row.model,isDefault:row.isDefault===true});
    cursor=page.nextCursor??undefined;
    if(cursor!==undefined&&(typeof cursor!=='string'||!cursor||seen.has(cursor)||seen.size>=100))throw Error('Invalid Codex catalog pagination.');
    if(cursor)seen.add(cursor);
  }while(cursor);
  return [...models.values()];
}
export async function discoverCodexModels():Promise<CodexModel[]> {
  const directory=await mkdtemp(join(tmpdir(),'augment-catalog-'));
  const env={...process.env};delete env.OPENAI_API_KEY;delete env.CODEX_API_KEY;
  let server:CodexServer|undefined;
  try {
    server=new CodexServer(findCodex(),['app-server','--listen','stdio://','-c','forced_login_method="chatgpt"','-c','model_provider="openai"'],directory,env);
    await server.request('initialize',{clientInfo:{name:'augment_config',version:'0.12.0'},capabilities:{experimentalApi:true}},10000);
    server.notify('initialized');
    return await readCodexModels((...args)=>server!.request(...args));
  }finally{server?.close();await server?.stopped;await rm(directory,{recursive:true,force:true});}
}
