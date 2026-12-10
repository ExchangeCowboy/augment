import {randomUUID,createHash} from 'node:crypto';
import type {Tools} from '../../../../app/tools.ts';
import {MemoryStack} from '../../../remember/stack.ts';
import {fullDocument,validatePublication} from '../../../cortex/store.ts';
import {executeSync as cortex} from '../../../cortex/tools/cortex/cortex.ts';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
/** Caller holds ordinary access lock. Persist intent and native revision identity
 * before file effects so a stopped publication can be resumed or forgotten. */
export async function publish(tools:Tools,stack:MemoryStack,args:{path:string;revision:string;content:string;sources:string[];facts:string[]}){
 if(!tools.enabled('cortex'))throw Error('Cortex is disabled.');
 validatePublication(tools.root,args.path,args.content);
 if(!args.sources.length)throw Error('Original sources required.');
 args.sources.forEach(id=>stack.store.source(id));const factSources=args.facts.flatMap(id=>stack.fact(id).sources.map(row=>String(row.source)));args={...args,sources:[...new Set([...args.sources,...factSources])]};
 const prior=stack.documents().find(doc=>doc.path===args.path);
 if(prior?.status==='published'&&prior.content===args.content&&args.sources.every(id=>prior.sources.includes(id))&&args.facts.every(id=>prior.facts.includes(id))){if(fullDocument(tools.root,args.path).content!==prior.content)throw Error('Cortex changed outside Dream; read current state.');return {revision:prior.revision,state:prior,retained:true};}
 let before:string|null=null;
 if(args.revision)before=fullDocument(tools.root,args.path).content;
 if(before!==null&&hash(before)!==args.revision&&!(prior?.status==='pending'&&before===prior.content&&args.content===prior.content))throw Error('Stale Cortex revision; read again.');
 // An interrupted identical desired publication reuses its intent and history ID.
 const resuming=prior?.status==='pending'&&prior.content===args.content;
 if(prior?.status==='pending'&&!resuming)throw Error('Pending Cortex publication: read and resume its desired content first.');
 let record:any=prior;
 if(!resuming){
  if(prior&&before!==prior.content)throw Error('Cortex changed outside Dream; reconcile before publication.');
  const historyId=before===null?null:randomUUID();
  const revisions=[...(prior?.revisions??[]),...(historyId?[{path:'.revisions/'+historyId+'.md',revision:hash(before!)}]:[])];
  record={path:args.path,base:prior?prior.base:before,before,content:args.content,fileRevision:hash(args.content),revisions,historyId,sources:[...new Set([...(prior?.sources??[]),...args.sources])],facts:[...new Set([...(prior?.facts??[]),...args.facts])],status:'pending'};
  const saved=stack.document(args.path,prior?.revision??0,record,record.sources);record={...record,revision:saved.revision};
 }
 const {revision,...state}=record;
 return stack.publishDocument(args.path,revision,{...state,status:'published'},record.sources,()=>{
  if(!tools.enabled('cortex'))throw Error('Cortex is disabled.');
  let current:string|null=null;try{current=fullDocument(tools.root,args.path).content;}catch(error){if(record.before!==null)throw error;}
  if(current!==record.content){
   if(current!==record.before)throw Error('Cortex changed during publication; pending intent retained.');
   const result=cortex(tools,record.before===null?{action:'create',path:args.path,content:record.content}:{action:'update',path:args.path,revision:hash(record.before),old_text:record.before,new_text:record.content},record.historyId??undefined);
   if(!result.ok)throw Error(result.error??'Cortex publication failed; pending intent retained.');
  }
  const actual=fullDocument(tools.root,args.path);if(actual.revision!==record.fileRevision)throw Error('Cortex readback mismatch; pending intent retained.');
 });
}
