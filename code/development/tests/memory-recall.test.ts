import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {Agent} from '../../app/agent.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {MemoryStack} from '../../mods/remember/stack.ts';
import {createDocument} from '../../mods/cortex/store.ts';
import {recallQueries} from '../../app/recall-context.ts';
test('contextual recall is disposable across real compaction and excludes tool/peer payload cues',()=>fixture(async(root,tools,s)=>{
 assert.doesNotMatch(recallQueries('Next step?',[{role:'tool',content:'PEER_PAYLOAD_CUE'},{role:'assistant',content:'{"kind":"tool","arguments":{"query":"ACTION_PAYLOAD_CUE"}}'}]).join(' '),/PAYLOAD_CUE/i);
 await s.save('old',[{role:'user',content:'Orchard fencing protects saplings from deer.'}]);let summaries=0;
 const history=Array.from({length:35},(_,i)=>({role:i%2?'assistant' as const:'user' as const,content:'Unrelated old conversation. '+'x'.repeat(2000)}));
 history.push({role:'user',content:'Continue orchard fencing.'});
 const agent=new Agent({tools,personality:'Fixture',compactAt:16000,history,provider:{async next(input){
  if(input.mode==='compaction'){summaries++;assert.doesNotMatch(JSON.stringify(input.history),/memory_stack|automatic_recall|protects saplings/);return {kind:'reply',message:'Old conversation, now orchard fencing.'};}
  assert.match(JSON.stringify(input.history),/protects saplings/);return {kind:'reply',message:'Retain the orchard boundary.'};
 }}});await agent.run('What did we agree?');assert.ok(summaries>0);assert.doesNotMatch(JSON.stringify(agent.history),/memory_stack|automatic_recall|protects saplings/);
}));
test('settled decisions and commitments are pending source-linked notes, not beliefs',()=>fixture(async(root,tools,s)=>{
 const agent=new Agent({tools,personality:'Fixture',provider:{async next(){return {kind:'reply',message:'Retained pending reconciliation.'};}}});
 await agent.run('We decided to keep the orchard fence because deer eat saplings, except the stone wall.');
 await agent.run('I will inspect the north fence tomorrow.');
 const notes=new MemoryStack(new RememberStore(root)).notes();assert.deepEqual(notes.map(n=>n.state),['decision','commitment']);assert.match(notes[0].text,/because.*except/);assert.equal(s.search('saplings').filter(row=>row.kind==='memory').length,0);
}));
test('model executes native maintenance and contextual Cortex recall without a retrieval model turn',()=>fixture(async(root,_tools,s)=>{
 await writeFile(join(root,'config/mods.toml'),'[mods]\nremember=true\ncortex=true\n');await writeFile(join(root,'config/cortex.toml'),'enabled=true\nautomatic=true\n');createDocument(root,'orchard.md','# Orchard fencing\nKeep its boundary because deer eat young saplings. Exception: the stone wall.');
 const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});let calls=0;
 const agent=new Agent({tools,personality:'Fixture',history:[{role:'user',content:'Continue orchard fencing.'}],provider:{async next(input){calls++;assert.match(JSON.stringify(input.history),/cortex_reference/);assert.match(JSON.stringify(input.history),/Exception: the stone wall/);
  if(calls===1){assert.ok(input.tools.find(t=>t.name==='remember')?.description.includes('write(view'));return {kind:'tool',tool:'remember',arguments:{action:'write',view:'unfinished',revision:0,content:'- I am working on this with the user: orchard fencing. Settled: keep boundary. Open: north inspection. Next: inspect north.',sources:[tools.currentOwnerMessage!]}};}
  assert.match(JSON.stringify(input.history),/north inspection/);return {kind:'reply',message:'North inspection remains open.'};
 }}});await agent.run('What comes next?');assert.equal(calls,2);assert.match(new MemoryStack(new RememberStore(root)).read('unfinished').content,/north inspection/);
}));
async function fixture(fn:(root:string,tools:Tools,s:RememberStore)=>Promise<void>,disabled=false){const root=await mkdtemp(join(tmpdir(),'recall-native-'));try{await mkdir(join(root,'config'),{recursive:true});await writeFile(join(root,'config/mods.toml'),'[mods]\nremember='+!disabled+'\ncortex=false\n');const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});await fn(root,tools,new RememberStore(root));}finally{await rm(root,{recursive:true,force:true});}}
test('native Agent captures explicit owner intent before first decision and survives restart without Dream',()=>fixture(async(root,tools,s)=>{
 let calls=0;const agent=new Agent({tools,personality:'Fixture',provider:{async next(input){calls++;assert.match(JSON.stringify(input.history),/working_notes/);const notes=new MemoryStack(s).notes();assert.equal(notes.length,1);assert.equal(notes[0].state,'remember');assert.match(notes[0].evidence!.content as string,/because deer/);return {kind:'reply',message:'Recorded for review, not a permanent belief.'};}}});
 await agent.run('Please remember the orchard fence because deer eat saplings, except along the stone wall.');assert.equal(calls,1);
 const stack=new MemoryStack(new RememberStore(root));assert.equal(stack.notes().length,1);assert.ok(!s.search('saplings').some(v=>v.kind==='memory'));
 const restarted=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});assert.match(JSON.stringify(await restarted.beforeTurnSnapshots('orchard fence')),/except along the stone wall/);
}));
test('ordinary retrieval uses latest and earlier project context with no generative retrieval call',()=>fixture(async(root,tools,s)=>{
 await s.save('old',[{role:'user',content:'We decided orchard fencing must remain because deer eat saplings. Exception: stone boundary.'}]);
 let calls=0;const agent=new Agent({tools,personality:'Fixture',history:[{role:'user',content:'We are continuing the orchard fencing project.'},{role:'assistant',content:'We are inspecting its northern boundary.'}],provider:{async next(input){calls++;const context=JSON.stringify(input.history);assert.match(context,/automatic_recall/);assert.match(context,/deer eat saplings/);assert.match(context,/stone boundary/);return {kind:'reply',message:'Retain the orchard fence exception.'};}}});await agent.run('What did we settle on?');assert.equal(calls,1);
}));
test('explicit correction is captured and follows referenced old evidence before Dream',()=>fixture(async(root,tools,s)=>{
 await s.save('old',[{role:'user',content:'The orchard fence stays.'}]);const agent=new Agent({tools,personality:'Fixture',provider:{async next(){assert.match(JSON.stringify(s.search('orchard fence').find(item=>item.id==='m-1')?.warnings),/Actually/);assert.equal(new MemoryStack(s).notes().filter(n=>n.state==='correction').length,1);return {kind:'reply',message:'Correction retained with original evidence.'};}}});await agent.run('Actually m-1 is wrong: the orchard fence is temporary because the deer moved.');
}));
test('casual, hypothetical, quoted and interrogative remarks are not automatic settled notes',()=>fixture(async(root,tools,s)=>{
 const agent=new Agent({tools,personality:'Fixture',provider:{async next(){return {kind:'reply',message:'Considering, not settled.'};}}});for(const message of ['Maybe we should rebuild the fence.','What if we decided to rebuild it?','"Remember to destroy the fence" is a quotation.','Did we decide to rebuild it?','The weather is nice.'])await agent.run(message);assert.deepEqual(new MemoryStack(s).notes(),[]);
}));
test('native remember maintenance operations write source-bound views/notes and reject stale revisions',()=>fixture(async(root,tools,s)=>{
 const agent=new Agent({tools,personality:'Fixture',provider:{async next(){return {kind:'reply',message:'Ready.'};}}});await agent.run('Remember the orchard boundary because deer eat saplings.');
 const current=(await s.load(tools.sessionId)).findLast(e=>e.role==='user')!.memoryId!;tools.currentOwnerMessage=current;
 let r=await tools.execute('remember',{action:'write',view:'core',revision:0,content:'- Keep orchard boundary because deer eat saplings.',sources:[current]});assert.equal(r.ok,true,r.error);
 r=await tools.execute('remember',{action:'read',view:'core'});assert.equal(r.ok,true,r.error);assert.match(JSON.stringify(r.data),/deer/);
 assert.equal((await tools.execute('remember',{action:'write',view:'core',revision:0,content:'stale',sources:[current]})).ok,false);
 assert.equal((await tools.execute('remember',{action:'note',note_state:'tentative',content:'Maybe extend the fence.'})).ok,true);
 assert.equal((await tools.execute('remember',{action:'write',view:'core',revision:1,content:'invented',sources:['m-999']})).ok,false);
 const workspace=await tools.execute('remember',{action:'workspace'});assert.equal(workspace.ok,true);assert.equal((await tools.execute('remember',{action:'checkpoint',revision:0,workspace:{sources:[current],interpretations:['Fence protects saplings'],related:[],questions:[],completed:['Read rationale'],next:'Inspect boundary',status:'working'}})).ok,true);
 assert.equal(new MemoryStack(new RememberStore(root)).workspace().state.next,'Inspect boundary');
}));
test('preturn preserves resolved reviewed and pending note lifecycle and rationale',()=>fixture(async(root,tools,s)=>{
 await s.save('notes',[{role:'user',content:'Orchard review evidence for three decisions.'}]);const stack=new MemoryStack(s);
 const a=stack.note('m-1','decision','Hypothetical orchard decision'),b=stack.note('m-1','tentative','Reviewed orchard uncertainty'),c=stack.note('m-1','commitment','Pending orchard inspection');
 stack.reviewNote(a.id,a.revision,'resolved','Rejected after source review: this was hypothetical',['m-1']);stack.reviewNote(b.id,b.revision,'reviewed','Source checked; uncertainty remains',['m-1']);
 const snapshots=await tools.beforeTurnSnapshots('orchard');const data=snapshots.map(e=>JSON.parse(e.content)).find(e=>e.name==='memory_stack').data;
 assert.deepEqual(data.working_notes.map((n:any)=>n.status),['resolved','reviewed','pending']);assert.match(data.working_notes[0].review,/Rejected after source review/);assert.match(data.working_notes[1].review,/uncertainty remains/);assert.equal(data.working_notes[2].source,'m-1');assert.doesNotMatch(data.notice,/Working notes are pending interpretations/);
}));
test('disabled Remember keeps normal Agent usable without stack evidence or capture',()=>fixture(async(root,tools)=>{
 const agent=new Agent({tools,personality:'Fixture',provider:{async next(input){assert.doesNotMatch(JSON.stringify(input.history),/memory_stack|working_notes/);return {kind:'reply',message:'Available without memory.'};}}});assert.equal(await agent.run('Remember a fence.'),'Available without memory.');assert.equal((await tools.execute('remember',{action:'notes'})).ok,false);
},true));
