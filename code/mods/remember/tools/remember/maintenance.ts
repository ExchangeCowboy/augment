import {join} from 'node:path';
import type {Arguments} from '../../../../app/types.ts';
import type {Tools} from '../../../../app/tools.ts';
import {RememberStore} from '../../store.ts';
import {MemoryStack,type DreamWorkspace,type NoteState,type View} from '../../stack.ts';

/** Existing remember tool's working-state operations. All roots/scope/current
 * owner evidence are harness-owned, never accepted from model arguments.
 */
export function maintain(tools:Tools,args:Arguments){
 const store=new RememberStore(tools.root),stack=new MemoryStack(store);
 tools.checkAccess(join(tools.root,'memory/mainmemory.db'),['write','note','checkpoint'].includes(String(args.action)));
 if(args.action==='read'||args.action==='write'){
  if(args.view!=='core'&&args.view!=='unfinished')throw Error('Choose view core or unfinished.');
  tools.checkAccess(join(tools.root,'memory',args.view==='core'?'corememory.md':'unfinished.md'),true);
  if(args.action==='read')return stack.read(args.view as View);
  if(typeof args.content!=='string'||!Array.isArray(args.sources)||args.sources.some(v=>typeof v!=='string'))throw Error('Supply content and original sources.');
  if(!Number.isSafeInteger(args.revision))throw Error('Supply the exact integer revision from read.');
  return stack.write(args.view,args.revision as number,args.content,args.sources as string[]);
 }
 if(args.action==='notes')return stack.notes();
 if(args.action==='note'){
  const current=tools.currentOwnerMessage;if(!current||store.source(current).role!=='user')throw Error('A durably recorded current owner message is required.');
  if(typeof args.content!=='string'||typeof args.note_state!=='string')throw Error('Supply content and explicit note_state.');
  return stack.note(current,args.note_state as NoteState,args.content);
 }
 if(args.action==='workspace')return stack.workspace();
 if(args.action==='checkpoint'){
  if(!Number.isSafeInteger(args.revision))throw Error('Supply the exact integer revision from workspace.');
  return stack.checkpoint(args.revision as number,args.workspace as DreamWorkspace);
 }
 throw Error('Unknown working memory operation.');
}
