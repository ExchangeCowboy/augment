import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '../dependencies/toml.ts';
import {parseConfig} from '../config.ts';
import {configText} from '../config-text.ts';
import {commitConfiguration} from '../config-transaction.ts';
import {SKINS} from '../skins.ts';
import {DEFAULT_TERMINAL_ACCENT,terminalAccent} from '../terminal-theme.ts';
import {loadPersonalName} from '../personal-name.ts';
const revision=(text:string)=>createHash('sha256').update(text).digest('hex');
/** Share TUI values and the native config transaction; expose no provider secrets. */
export function presentation(root:string){
 const file=join(root,'config/augment.toml');let queue:Promise<unknown>=Promise.resolve();
 async function get(){const source=await readFile(file,'utf8'),config=parseConfig(parse(source));return {revision:revision(source),agentName:config.agent_name??'',name:await loadPersonalName(root),accent:config.terminal?.accent??DEFAULT_TERMINAL_ACCENT,skins:SKINS};}
 function save(value:Record<string,unknown>){const snapshot=structuredClone(value);const next=queue.catch(()=>{}).then(async()=>{
  if(Object.keys(snapshot).sort().join(',')!=='accent,agentName,revision'||typeof snapshot.revision!=='string'||typeof snapshot.agentName!=='string'||snapshot.agentName.length>4096||/[\x00-\x1f\x7f]/.test(snapshot.agentName))throw Object.assign(Error('Invalid name or appearance settings'),{status:400});
  let accent:string;try{accent=terminalAccent(snapshot.accent);}catch{throw Object.assign(Error('Accent must be a six-digit hex color'),{status:400});}
  const before=await readFile(file,'utf8');if(revision(before)!==snapshot.revision)throw Object.assign(Error('Configuration changed in another tab or terminal. Reload settings before saving; your edits are retained.'),{status:409});
  const doc=parse(before);doc.agent_name=snapshot.agentName;doc.terminal=Object.assign(Object.create(null),doc.terminal??{},{accent});parseConfig(doc);
  await commitConfiguration([{path:file,before,content:configText(before,doc)}],join(root,'config'));return get();
 });queue=next;return next;}
 return {get,save};
}
