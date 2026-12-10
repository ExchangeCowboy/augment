import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {MemoryStack} from '../../mods/remember/stack.ts';
import {dreamMemory} from '../../mods/dream/tools/dream/dream.ts';
async function fixture(fn:(t:Tools,s:RememberStore)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'dream-positive-'));try{await mkdir(join(root,'config'),{recursive:true});await writeFile(join(root,'config/mods.toml'),'[mods]\nremember=true\ndream=true\n');const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});const store=new RememberStore(root);await store.save('s',[{role:'user',content:'Remember winter apples because summer heat spoils them; except cool storage.'},{role:'assistant',content:'We will keep the exception.'}]);await fn(tools,store);}finally{await rm(root,{recursive:true,force:true});}}
const tool=(name:string,args:Record<string,unknown>)=>({kind:'tool' as const,tool:name,arguments:args});
test('Dream uses whole exchanges, persists source-linked writes and explicit reflection, resumes without regeneration',()=>fixture(async(tools,s)=>{
 let calls=0;const stack=new MemoryStack(s);stack.note('m-1','remember',s.source('m-1').content);
 const actions=[tool('dream-write',{view:'core',revision:0,content:'Winter apples because heat spoils them; cool storage is an exception. '+'Why matters. '.repeat(300),sources:['m-1']}),tool('dream-review',{id:stack.notes()[0].id,revision:1,status:'resolved',review:'Preserved rationale and exception in core.',sources:['m-1']}),tool('dream-finish',{reflection:'Capture succeeded; retrieval not yet tested. Heat is the reason, not frequency.',next:'',status:'complete'})];
 const provider={async next(input:any){calls++;assert.equal(input.mode,'dream');assert.ok(input.tools.some((v:any)=>v.name==='dream-write'));assert.match(input.history[0].content,/We will keep the exception/);return actions.shift()!;}};
 await dreamMemory({tools,provider,guidance:'Fixture'});assert.equal(stack.pending().length,0);assert.match(stack.read('core').content,/cool storage/);assert.equal(stack.notes()[0].review,'Preserved rationale and exception in core.');assert.equal(stack.workspace().state.status,'complete');assert.match(stack.workspace().state.completed.join(' '),/Capture succeeded/);
 await dreamMemory({tools,provider,guidance:'Fixture'});assert.equal(calls,3);
 const preview=s.preview('source','m-1');s.forget('source','m-1',preview.receipt);assert.equal(stack.read('core').content,'');assert.equal(stack.notes().length,0);assert.equal(stack.workspace().revision,0);
}));
test('Dream cancellation after provider result cannot write or acknowledge; pending workspace survives restart',()=>fixture(async(tools,s)=>{
 const abort=new AbortController();await assert.rejects(dreamMemory({tools,guidance:'Fixture',signal:abort.signal,provider:{async next(){abort.abort();return tool('dream-write',{view:'core',revision:0,content:'Must not save',sources:['m-1']});}}}));const stack=new MemoryStack(new RememberStore(s.root));assert.equal(stack.read('core').content,'');assert.equal(stack.pending().length,1);assert.equal(stack.workspace().state.status,'working');
}));
test('Dream facts are source-bound, repeat-safe and multiple facts can share evidence; waiting resumes',()=>fixture(async(tools,s)=>{
 const stack=new MemoryStack(s),candidate={text:'Winter apples because summer heat spoils them',subject:'owner',type:'statement',qualifier:'Except cool storage',sources:[{id:'m-1',quote:s.source('m-1').content}],relations:[]};
 const actions=[tool('dream-fact',{candidate}),tool('dream-fact',{candidate}),tool('dream-fact',{candidate:{...candidate,text:'Cool storage is an exception'}}),tool('dream-finish',{reflection:'Saved two source-backed assertions, not independent testimony.',next:'Confirm storage context',status:'waiting'})];
 await dreamMemory({tools,guidance:'Fixture',provider:{async next(){return actions.shift()!;}}});
 assert.equal(stack.pending().length,1);assert.equal(stack.workspace().state.status,'waiting');assert.equal(s.search('apples storage',20).filter(v=>v.kind==='memory').length,2);
 await dreamMemory({tools,guidance:'Fixture',provider:{async next(input){assert.match(input.history[0].content,/Confirm storage context/);return tool('dream-finish',{reflection:'Retained the explicit exception; further quality testing not performed.',next:'',status:'complete'});}}});assert.equal(stack.pending().length,0);
 const p=s.preview('source','m-1');s.forget('source','m-1',p.receipt);assert.equal(s.search('apples storage',20).filter(v=>v.kind==='memory').length,0);
}));
test('Dream dependency denial occurs before provider decision',()=>fixture(async(tools)=>{tools.settings.remember=false;let calls=0;await assert.rejects(dreamMemory({tools,guidance:'Fixture',provider:{async next(){calls++;return {kind:'reply',message:'no'};}}}),/requires enabled/);assert.equal(calls,0);}));
