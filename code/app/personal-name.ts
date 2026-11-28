import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fitLine} from './terminal-layout.ts';
import {loadConfig} from './config.ts';
export function terminalName(value:string):string{return fitLine(value.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim(),40);}
/** Identity fallback never infers a name from user.md/A2A IDs. */
export function personalName(soul:string):string{
 const field=/^\s*(?:[-*]\s+)?(?:\*\*)?(?:Personal name|Name)(?:\*\*)?\s*:\s*(?:\*\*)?(.+?)\s*$/im.exec(soul)?.[1];
 const prose=/\b(?:Your|My) (?:personal )?name is ([^\r\n.!?]+)[.!?]?(?:\s|$)/i.exec(soul)?.[1];
 const raw=(field??prose??'').replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\*\*$/,'').replace(/\s+/g,' ').trim();
 return !raw||/^(?:unnamed|not (?:yet )?(?:set|chosen)|none|\(.*\))$/i.test(raw)?'AUGMENT':fitLine(raw,40);
}
export async function loadPersonalName(root:string):Promise<string>{
 const config=await loadConfig(join(root,'config/augment.toml'));
 if(config.agent_name?.trim()){
  const name=terminalName(config.agent_name.replace(/[\r\n]/g,' '));
  if(name)return name;
 }
 try{return personalName(await readFile(join(root,'identity/soul.md'),'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return 'AUGMENT';throw error;}
}
