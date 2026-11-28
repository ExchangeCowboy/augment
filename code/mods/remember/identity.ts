import { readFileSync,writeFileSync,renameSync,unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Tools } from '../../app/tools.ts';
import { validateSoul } from '../../app/soul.ts';
import { validateUserProfile } from '../../app/user-profile.ts';
import { RememberStore,digest } from './store.ts';
const START='<!-- remember:managed:start -->',END='<!-- remember:managed:end -->';
export function replaceManaged(before:string,content:string){
 if(before.split(START).length!==2||before.split(END).length!==2||before.indexOf(START)>before.indexOf(END))throw Error('Exactly one owner-created remember managed section required.');
 if(/remember:managed|souloverride|tool[_ -]?policy|permission|ignore.*instruction|override.*owner/i.test(content))throw Error('Managed memory cannot alter instruction authority or policy.');
 return before.slice(0,before.indexOf(START)+START.length)+'\n'+content.trim()+'\n'+before.slice(before.indexOf(END));
}
function publish(file:string,before:string,after:string){if(readFileSync(file,'utf8')!==before)throw Error('Identity changed; proposal not applied.');const temp=`${file}.${randomUUID()}.tmp`;try{writeFileSync(temp,after,{flag:'wx',mode:0o600});if(readFileSync(file,'utf8')!==before)throw Error('Identity changed before publication.');renameSync(temp,file);}finally{try{unlinkSync(temp);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}}
export function propose(tools:Tools,target:'user'|'soul',content:string,sources:string[]){
 tools.checkAccess(join(tools.root,'memory/mainmemory.db'),true);tools.checkAccess(join(tools.root,'identity',`${target}.md`),true);
 if(!tools.enabled('remember')||tools.toolConfig('remember')[`${target}_updates`]!==true)throw Error(`${target} maintenance disabled.`);
 if(target==='soul'&&!tools.loaded.has('augment-core-profiler'))throw Error('Load augment-core-profiler before soul proposal.');
 const store=new RememberStore(tools.root),file=join(tools.root,'identity',`${target}.md`),before=readFileSync(file,'utf8'),after=replaceManaged(before,content);
 (target==='soul'?validateSoul:validateUserProfile)(after);if(!sources.length)throw Error('Source-backed proposals require sources.');for(const id of sources)store.source(id);
 const id=digest([store.scope,target,before,after,sources]);store.transaction(db=>{for(const source of sources){if(!db.prepare('SELECT 1 FROM messages WHERE scope=? AND id=?').get(store.scope,source))throw Error('Source deleted.');}db.prepare("INSERT OR IGNORE INTO proposals VALUES(?,?,?,?,?,?,'review')").run(store.scope,id,target,before,after,JSON.stringify(sources));});return id;
}
export function review(tools:Tools){return new RememberStore(tools.root).transaction(db=>db.prepare('SELECT id,target,before,after,sources,state FROM proposals WHERE scope=? ORDER BY rowid').all('local-owner'));}
export function apply(tools:Tools,id:string,undo=false){const store=new RememberStore(tools.root);return store.transaction(db=>{const row=db.prepare('SELECT * FROM proposals WHERE scope=? AND id=?').get(store.scope,id);if(!row)throw Error('Proposal missing/deleted.');const target=String(row.target);tools.checkAccess(join(tools.root,'identity',`${target}.md`),true);if(!tools.enabled('remember')||tools.toolConfig('remember')[`${target}_updates`]!==true)throw Error('Identity maintenance disabled.');
 if((!undo&&row.state==='applied')||(undo&&row.state==='undone'))return {id,state:row.state};if((!undo&&row.state!=='review')||(undo&&row.state!=='applied'))throw Error('Invalid proposal transition.');for(const source of JSON.parse(row.sources as string))if(!db.prepare('SELECT 1 FROM messages WHERE scope=? AND id=?').get(store.scope,source))throw Error('Source deleted.');
 const before=String(undo?row.after:row.before),after=String(undo?row.before:row.after);publish(join(tools.root,'identity',`${target}.md`),before,after);db.prepare('UPDATE proposals SET state=? WHERE scope=? AND id=?').run(undo?'undone':'applied',store.scope,id);return {id,state:undo?'undone':'applied',effective:'next personality refresh'};});}
/** Explicit owner-local administrative command; never a model recall tool. */
export async function administrative(tools:Tools,command?:string):Promise<string|undefined>{if(!command)return;const [action,id,...extra]=command.trim().split(/\s+/);if(!['review','apply','undo','retry'].includes(action))return;if(extra.length)throw Error('Expected /dream review or /dream apply|undo <proposal-id>.');if(!tools.enabled('dream')||!tools.enabled('remember'))throw Error('Dream/remember disabled.');if(action==='review')return JSON.stringify(review(tools),null,2);if(action==='retry'){if(!id)throw Error('Batch ID required.');new RememberStore(tools.root).retry(id);return `Failed work unlocked for one focused retry; run /dream ${id}. Successful slots remain unchanged.`;}if(!id)throw Error('Proposal ID required.');return JSON.stringify(apply(tools,id,action==='undo'));}
