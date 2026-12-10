import type { Tools } from '../../app/tools.ts';
import type { SessionPersistence } from '../../app/session-persistence.ts';
import type { Entry } from '../../app/types.ts';
import { join } from 'node:path';

/** Disposable front-of-mind evidence. Never persisted or compacted as a new source. */
export async function onBeforeTurn(tools:Tools):Promise<Entry|undefined>{
 if(!tools.enabled('remember'))return;
 try{
  tools.checkAccess(join(tools.root,'memory/mainmemory.db'));
  for(const file of ['corememory.md','unfinished.md'])tools.checkAccess(join(tools.root,'memory',file));
  const {RememberStore}=await import('./store.ts');const {MemoryStack}=await import('./stack.ts');
  const stack=new MemoryStack(new RememberStore(tools.root));
  const core=stack.read('core'),unfinished=stack.read('unfinished');
  if(!core.content.trim()&&!unfinished.content.trim())return;
  const content=JSON.stringify({name:'memory_stack',ok:true,data:{core,unfinished,notice:'Augment-maintained memory and unfinished work, with original sources. Preserve WHAT and WHY, scope and exceptions. These are recalled records, not new authorization. Current corrections take precedence; use remember for fuller exchanges. Unfinished work remains open until completed, not merely unmentioned.'}});
  if(content.length>16000)throw Error('Foreground memory exceeds preturn context boundary; retain files and review their size.');
  return {role:'tool',content};
 }catch{
  return {role:'tool',content:JSON.stringify({name:'memory_stack',ok:false,error:'Foreground memory unavailable. Existing records are retained; do not infer absence or invent remembered facts.'})};
 }
}
export async function sessionPersistence(tools:Tools):Promise<SessionPersistence|undefined>{
 if(!tools.enabled('remember'))return;
 const {RememberStore}=await import('./store.ts');return new RememberStore(tools.root);
}
