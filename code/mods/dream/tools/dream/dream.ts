import { withAccessLock } from '../../../../app/access.ts';
import type { Tools } from '../../../../app/tools.ts';
import type { Arguments,Provider,ToolResult } from '../../../../app/types.ts';
import { RememberStore } from '../../../remember/store.ts';
import { meteredProvider, type RunUsage } from '../../../../app/usage.ts';
import { randomUUID } from 'node:crypto';
export const DREAM_SCHEMA={type:'object',properties:{candidates:{type:'array',maxItems:20,items:{type:'object',properties:{text:{type:'string'},subject:{type:'string'},type:{type:'string',enum:['statement','inference']},qualifier:{type:'string'},relations:{type:'array',items:{type:'object',properties:{target:{type:'string'},kind:{type:'string',enum:['related','change','disagreement','exception','supersedes']}},required:['target','kind'],additionalProperties:false}},sources:{type:'array',items:{type:'object',properties:{id:{type:'string'},quote:{type:'string'}},required:['id','quote'],additionalProperties:false}}},required:['text','subject','type','qualifier','sources','relations'],additionalProperties:false}}},required:['candidates'],additionalProperties:false};
type Options={tools:Tools;provider:Provider;id?:string;guidance:string;maxBatches?:number;onProgress?:(id:string)=>void;onReport?:(report:string)=>void;signal?:AbortSignal};
export async function dreamMemory(options:Options):Promise<string[]>{
 const {tools,signal}=options,trace=await tools.startDiagnosticTurn(randomUUID());
 const run:RunUsage={startedAt:new Date().toISOString(),elapsedMs:0,failed:true,calls:[]};
 const provider=meteredProvider(options.provider,run,trace);
 tools.checkAccess(tools.root+'/memory/mainmemory.db',true);
 if(!tools.enabled('dream')||!tools.enabled('remember')||!await tools.sessionPersistence())throw Error('Dream requires enabled Dream and remember mod/tool.');
 const store=new RememberStore(tools.root),reports:string[]=[];
 const commit=(id:string,candidates:unknown[]|null,error?:string)=>withAccessLock(tools.root,true,async()=>{tools.checkAccess(tools.root+'/memory/mainmemory.db',true);return store.commit(id,candidates,error);});
 const batches=Math.min(100,Math.max(1,options.maxBatches??10));
 for(let n=0;n<batches;n++){
 signal?.throwIfAborted();let id=options.id;
 if(!id){const sources=store.pending(6000);if(!sources.length)break;id=store.batch(sources);}
 if(!id)throw Error('Batch identity unavailable.');
 options.onProgress?.(id);let work=store.work(id);
 if(work.outcome==='indexed'||work.outcome==='empty-unverified'){reports.push(`Dream ${id}: retained ${work.outcome} receipt; no regeneration.`);if(options.id)break;continue;}
 if(Number(work.attempts)>=2){reports.push(`Dream ${id}: unresolved ${work.outcome}; retry limit reached. Raw sources remain searchable.`);if(options.id)break;continue;}
 const shortlist=store.search(work.sources.map((v:{content:string})=>v.content).join(' ').slice(0,2000),5);
 while(shortlist.length&&Buffer.byteLength(JSON.stringify({batch:id,sources:work.sources,related:shortlist}))>9000)shortlist.pop();
 while(Number(work.attempts)<2){
 signal?.throwIfAborted();
 if(work.candidates){
 try{const failures=store.failures(id);const response=await provider.next({instructions:options.guidance+' Repair only supplied failed slots. Return {repairs:[{slot,candidate}]} with the same candidate schema. Do not regenerate successful slots.',history:[{role:'user',content:JSON.stringify({batch:id,sources:work.sources,failures,candidates:failures.map(v=>({slot:v.slot,candidate:work.candidates[Number(v.slot)]}))})}],tools:[],mode:'dream',responseSchema:{type:'object',properties:{repairs:{type:'array',items:{type:'object',properties:{slot:{type:'integer'},candidate:DREAM_SCHEMA.properties.candidates.items},required:['slot','candidate'],additionalProperties:false}}},required:['repairs'],additionalProperties:false},timeoutMs:Number(tools.toolConfig('dream').timeout_seconds??300)*1000});signal?.throwIfAborted();if(response.kind!=='reply')throw Error('Expected reply');if(tools.toolConfig('remember').token_mode==='economy'&&Buffer.byteLength(response.message)>2400)throw Error('Dream economy output exceeds conservative 800-token estimate.');const envelope=JSON.parse(response.message);if(!envelope||Object.keys(envelope).join(',')!=='repairs'||!Array.isArray(envelope.repairs))throw Error('Invalid repair envelope');await withAccessLock(tools.root,true,async()=>{tools.checkAccess(tools.root+'/memory/mainmemory.db',true);store.repair(id!,envelope.repairs);});
 }catch(error){if(signal?.aborted)throw error;await commit(id,work.candidates);}
 work=store.work(id);break;
 }
 try{
 const response=await provider.next({instructions:options.guidance,history:[{role:'user',content:JSON.stringify({batch:id,sources:work.sources,related:shortlist})}],tools:[],mode:'dream',responseSchema:DREAM_SCHEMA,timeoutMs:Number(tools.toolConfig('dream').timeout_seconds??300)*1000});
 signal?.throwIfAborted();if(response.kind!=='reply')throw Error('Dream requires JSON reply.');if(tools.toolConfig('remember').token_mode==='economy'&&Buffer.byteLength(response.message)>2400)throw Error('Dream economy output exceeds conservative 800-token estimate.');const envelope=JSON.parse(response.message);
 if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Object.keys(envelope).join(',')!=='candidates'||!Array.isArray(envelope.candidates)||envelope.candidates.length>20)throw Error('Invalid Dream envelope.');
 await commit(id,envelope.candidates);
 }catch(error){if(signal?.aborted)throw error;await commit(id,null,'Malformed envelope or provider failure.');}
 work=store.work(id);if(work.outcome==='indexed'||work.outcome==='empty-unverified')break;
 }
 if(work.outcome==='indexed')for(const target of ['user','soul'] as const){
 if(tools.toolConfig('remember')[`${target}_updates`]!==true)continue;
 try{if(target==='soul'){const loaded=await tools.execute('load-skill',{name:'augment-core-profiler'});if(!loaded.ok)throw Error('Profiler unavailable.');}
 const {readFile}=await import('node:fs/promises');const {join}=await import('node:path');const current=await readFile(join(tools.root,'identity',target+'.md'),'utf8');
 if(Buffer.byteLength(current)>16000)throw Error('Identity proposal exceeds bounded request; file unchanged, no soul length policy imposed.');
 const response=await provider.next({instructions:options.guidance+' Optional managed '+target+' section only. Preserve owner instructions, never alter policy. Return {content, sources}; empty content means no proposal. Follow loaded profiler for soul.',history:[{role:'user',content:JSON.stringify({current,sources:work.sources,profiler:target==='soul'?await tools.skills.load('augment-core-profiler'):undefined})}],tools:[],mode:'dream',responseSchema:{type:'object',properties:{content:{type:'string'},sources:{type:'array',items:{type:'string'}}},required:['content','sources'],additionalProperties:false},timeoutMs:Number(tools.toolConfig('dream').timeout_seconds??300)*1000});
 signal?.throwIfAborted();if(response.kind!=='reply')throw Error('Expected proposal JSON');const proposal=JSON.parse(response.message);if(typeof proposal.content!=='string'||!Array.isArray(proposal.sources)||proposal.sources.some((source:unknown)=>typeof source!=='string'||!work.sources.some((v:{id:string})=>v.id===source)))throw Error('Invalid proposal sources.');if(proposal.content.trim()){const identity=await import('../../../remember/identity.ts');const proposalId=await withAccessLock(tools.root,true,async()=>{const proposalId=identity.propose(tools,target,proposal.content,proposal.sources);if(tools.toolConfig('remember').automatic_updates===true)identity.apply(tools,proposalId);return proposalId;});reports.push(`Dream ${id}: ${target} proposal ${proposalId}; review/undo available.`);}
 }catch(error){if(signal?.aborted)throw error;reports.push(`Dream ${id}: unresolved optional ${target} proposal; file unchanged or review required: ${error instanceof Error?error.message:'validation failure'}`);}
 }
 const report=`Dream ${id}: ${work.outcome}; attempts ${work.attempts}. Source coverage is not semantic completeness; unresolved slots remain visible. Raw remember remains available.`;reports.push(report);options.onReport?.(report);if(options.id)break;
 }
 return reports.length?reports:['No unscanned sources. Check Dream reports for unresolved work; this does not prove completeness.'];
}
export async function execute(tools:Tools,args:Arguments):Promise<ToolResult>{if(Object.keys(args).length)throw Error('dream expects no arguments.');if(!tools.enabled('remember')||!await tools.sessionPersistence())throw Error('Remember disabled; Dream unavailable.');return {ok:true,data:new RememberStore(tools.root).reports()};}
