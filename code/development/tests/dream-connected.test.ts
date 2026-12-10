import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm,readdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {MemoryStack} from '../../mods/remember/stack.ts';
import {dreamMemory} from '../../mods/dream/tools/dream/dream.ts';
import {createDocument,readDocument} from '../../mods/cortex/store.ts';
const call=(tool:string,args:any)=>({kind:'tool' as const,tool,arguments:args});
const finish=()=>call('dream-finish',{reflection:'Native fixture publication read back; model quality not evaluated.',next:'',status:'complete'});
async function fixture(fn:(t:Tools,s:RememberStore,stack:MemoryStack)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'dream-connected-'));try{await mkdir(join(root,'config'));await writeFile(join(root,'config/cortex.toml'),'enabled=true\nautomatic=true\n');await writeFile(join(root,'config/mods.toml'),'[mods]\nremember=true\ndream=true\ncortex=true\n');const t=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:root}),s=new RememberStore(root);await s.save('one',[{role:'user',content:'Winter apples need cold storage because heat spoils them; except hardy cultivars.'},{role:'assistant',content:'Keep the reason and exception.'}]);await fn(t,s,new MemoryStack(s));}finally{await rm(root,{recursive:true,force:true});}}
const search=()=>call('dream-cortex',{action:'search',query:'winter apples',path:''});
test('Dream explicitly rebases outside Cortex edits, rejects stale baselines, and forget preserves only source-free outside text',()=>fixture(async(t,s,stack)=>{
 let step=0;await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(){if(step++===0)return search();if(step===2)return call('dream-publish',{path:'rebased.md',revision:'',content:'# Apples\nCold storage from original exchange.\n',sources:['m-1'],facts:[]});return {kind:'reply',message:'Continue after foreground edit.'};}}});
 const old=readDocument(t.root,'rebased.md');const edit=await t.execute('cortex',{action:'update',path:'rebased.md',revision:old.revision,old_text:'# Apples',new_text:'# Apples\nOutside cultivar trial.'});assert.equal(edit.ok,true,edit.error);const outside=edit.data as {revision:string};
 const p=s.preview('source','m-1');assert.throws(()=>s.forget('source','m-1',p.receipt),/changed outside Dream/);
 step=0;await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(input){const last=step?JSON.parse(input.history.at(-1)!.content).result:null;switch(step++){
 case 0:return search();
 case 1:return call('dream-publish',{path:'rebased.md',revision:outside.revision,content:'# Apples\nOutside cultivar trial.\nUpdated source-backed cold storage.\n',sources:['m-1'],facts:[]});
 case 2:assert.equal(last.ok,false);assert.match(last.error,/changed outside Dream/);return call('dream-rebase-read',{path:'rebased.md'});
 case 3:assert.equal(last.ok,true,JSON.stringify(last));assert.match(last.data.current.content,/Outside cultivar trial/);assert.match(last.data.publication.content,/Cold storage/);return call('dream-rebase',{path:'rebased.md',revision:old.revision,baseline:'# Apples\nOutside cultivar trial.\n',rationale:'Remove original-exchange cold storage; retain independently authored cultivar trial.'});
 case 4:assert.equal(last.ok,false);assert.match(last.error,/Stale Cortex revision/);return call('dream-rebase',{path:'rebased.md',revision:outside.revision,baseline:'# Apples\nOutside cultivar trial.\n',rationale:'Remove original-exchange cold storage; retain independently authored cultivar trial.'});
 case 5:assert.equal(last.ok,true,JSON.stringify(last));return call('dream-publish',{path:'rebased.md',revision:outside.revision,content:'# Apples\nOutside cultivar trial.\nUpdated source-backed cold storage.\n',sources:['m-1'],facts:[]});
 default:assert.equal(last.ok,true,JSON.stringify(last));return finish();
 }}}});
 const restarted=new MemoryStack(new RememberStore(t.root));assert.equal(restarted.documents()[0].sources[0],'m-1');assert.match(restarted.documents()[0].rebase.rationale,/Remove original/);
 const preview=s.preview('source','m-1');s.forget('source','m-1',preview.receipt);assert.equal(readDocument(t.root,'rebased.md').content,'# Apples\nOutside cultivar trial.\n');assert.equal(restarted.documents().length,0);assert.equal((await readdir(join(t.root,'data/cortex/.revisions'))).length,0);
}));
test('Dream rebase respects explicitly disabled Cortex read and update actions',()=>fixture(async(t,s,stack)=>{
 let step=0;await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(){if(step++===0)return search();if(step===2)return call('dream-publish',{path:'scope.md',revision:'',content:'Source-derived cold storage',sources:['m-1'],facts:[]});return {kind:'reply',message:'Pause.'};}}});
 const revision=readDocument(t.root,'scope.md').revision;t.settings['cortex-read']=false;step=0;
 await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(input){const last=step?JSON.parse(input.history.at(-1)!.content).result:null;switch(step++){
 case 0:return call('dream-rebase-read',{path:'scope.md'});
 case 1:assert.equal(last.ok,false);assert.match(last.error,/read.*disabled/);t.settings['cortex-read']=true;t.settings['cortex-update']=false;return call('dream-rebase',{path:'scope.md',revision,baseline:'',rationale:'No independent content survives forgetting.'});
 default:assert.equal(last.ok,false);assert.match(last.error,/update.*disabled/);return {kind:'reply',message:'Configuration blocks reconciliation; leave waiting.'};
 }}}});assert.equal(stack.documents()[0].base,null);
}));
test('forget can clear denied pending publication before any Cortex directory exists',()=>fixture(async(t,s,stack)=>{
 t.settings['cortex-create']=false;let step=0;await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(){if(step++===0)return search();if(step===2)return call('dream-publish',{path:'Folder/denied.md',revision:'',content:'# Denied\nWinter apples',sources:['m-1'],facts:[]});return {kind:'reply',message:'Creation denied; work remains pending.'};}}});assert.equal(stack.documents()[0].status,'pending');const p=s.preview('source','m-1');s.forget('source','m-1',p.receipt);assert.equal(stack.documents().length,0);assert.throws(()=>s.source('m-1'),/deleted/i);
}));
test('outside edits refuse forget without deleting original source or overwriting the newer document',()=>fixture(async(t,s,stack)=>{
 let step=0;await dreamMemory({tools:t,guidance:'fixture',provider:{async next(){if(step++===0)return search();if(step===2)return call('dream-publish',{path:'guarded.md',revision:'',content:'# Guarded\nWinter apples',sources:['m-1'],facts:[]});return finish();}}});await writeFile(join(t.root,'data/cortex/guarded.md'),'# New owner edit\nDo not overwrite');const p=s.preview('source','m-1');assert.throws(()=>s.forget('source','m-1',p.receipt),/changed outside Dream/);assert.match(s.source('m-1').content,/Winter apples/);assert.match(readDocument(t.root,'guarded.md').content,/New owner edit/);assert.equal(stack.documents().length,1);
}));
test('failed native publication retains visible intent, resumes after restart, and forget preserves unrelated tracked documents',()=>fixture(async(t,s,stack)=>{
 await s.save('other',[{role:'user',content:'A separate orchard note for another season.'}]);
 const args={path:'pending.md',revision:'',content:'# Apples\nCold storage pending',sources:['m-1'],facts:[]};t.settings['cortex-create']=false;let step=0;
 await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(input){if(step++===0)return search();if(step===2)return call('dream-publish',args);const result=JSON.parse(input.history.at(-1)!.content).result;assert.equal(result.ok,false);if(step===3){assert.match(result.error,/disabled/);return finish();}assert.match(result.error,/pending Cortex publication/);return {kind:'reply',message:'Publication denied by saved action choice; desired content retained for explicit retry.'};}}});
 assert.equal(stack.documents()[0].status,'pending');assert.equal(stack.workspace().state.status,'waiting');await assert.rejects(readFile(join(t.root,'data/cortex/pending.md')));
 t.settings['cortex-create']=true;step=0;
 await dreamMemory({tools:t,guidance:'fixture',maxBatches:1,provider:{async next(input){if(step++===0)return search();const result=JSON.parse(input.history.at(-1)!.content).result;assert.equal(result.ok,true,JSON.stringify(result));if(step===2)return call('dream-publish',args);if(step===3)return call('dream-publish',{path:'other.md',revision:'',content:'# Separate\nAnother season',sources:['m-3'],facts:[]});return finish();}}});
 assert.equal(stack.documents().length,2);assert.ok(stack.documents().every(doc=>doc.status==='published'));const p=s.preview('source','m-1');s.forget('source','m-1',p.receipt);assert.deepEqual(stack.documents().map(doc=>doc.path),['other.md']);assert.match(readDocument(t.root,'other.md').content,/Another season/);await assert.rejects(readFile(join(t.root,'data/cortex/pending.md')));
}));
test('native Dream searches then updates matching Cortex document, restarts and selectively forgets all derived revisions',()=>fixture(async(t,s,stack)=>{
 const original=createDocument(t.root,'apples.md','# Apples\nOwner baseline\n');createDocument(t.root,'unrelated.md','# Other\nUnrelated preserved\n');let step=0;
 await dreamMemory({tools:t,guidance:'fixture',provider:{async next(input){
  if(step++===0)return search();
  const result=JSON.parse(input.history.at(-1)!.content).result;assert.equal(result.ok,true,JSON.stringify(result));
  if(step===2)return call('dream-publish',{path:'apples.md',revision:original.revision,content:'# Apples\nCold storage because heat spoils winter apples.\n',sources:['m-1'],facts:[]});
  assert.match(readDocument(t.root,'apples.md').content,/because heat/);return finish();
 }}});
 const restarted=new MemoryStack(new RememberStore(t.root));const publication=(restarted as any).documents()[0];assert.equal(publication.path,'apples.md');assert.deepEqual(publication.sources,['m-1']);assert.ok(publication.revisions.length);const old=await readFile(join(t.root,'data/cortex',publication.revisions[0].path),'utf8');assert.match(old,/Owner baseline/);
 const p=s.preview('source','m-1');s.forget('source','m-1',p.receipt);assert.equal(readDocument(t.root,'apples.md').content,'# Apples\nOwner baseline\n');assert.match(readDocument(t.root,'unrelated.md').content,/Unrelated preserved/);assert.equal((restarted as any).documents().length,0);assert.equal((await readdir(join(t.root,'data/cortex/.revisions'))).length,0);
}));
test('native Dream profiles affect selection before LIMIT and reconciliation preserves contradictory source history',()=>fixture(async(t,s,stack)=>{
 await s.save('change',[{role:'user',content:'Winter apples now use hardy cultivars; cold storage is optional because conditions changed.'},{role:'assistant',content:'That changes the former rule.'}]);await s.save('repeat',[{role:'user',content:'Winter apples now use hardy cultivars; cold storage is optional because conditions changed.'}]);
 const fact=(text:string,ids:string[])=>call('dream-fact',{candidate:{text,subject:'owner',type:'statement',qualifier:'winter apples',sources:ids.map(id=>({id,quote:s.source(id).content})),relations:[]}});
 let step=0,old='',replacement='';
 await dreamMemory({tools:t,guidance:'fixture',id:'m-3',provider:{async next(input){const result=step?JSON.parse(input.history.at(-1)!.content).result:null;if(result)assert.equal(result.ok,true,JSON.stringify(result));switch(step++){
 case 0:return fact('Winter apples require cold storage',['m-1']);
 case 1:old=String(s.search('apples',20).find(r=>r.kind==='memory')!.id);return fact('Winter apples optional cold storage',['m-3','m-5']);
 case 2:replacement=String(s.search('apples',20).find(r=>r.kind==='memory'&&r.id!==old)!.id);return call('dream-profile',{id:old,revision:0,profile:{importance:1,relevance:0,currency:'current',support:'direct',rationale:'Rare but enduring spoilage prevention',scope:'Winter harvest',exceptions:'Hardy cultivars'},sources:['m-1']});
 case 3:return call('dream-profile',{id:replacement,revision:0,profile:{importance:0.1,relevance:1,currency:'current',support:'direct',rationale:'Repeated current practice is not enduring importance',scope:'Current hardy harvest',exceptions:'Heat-sensitive cultivars'},sources:['m-3']});
 case 4:assert.equal(s.search('apples',1)[0].id,old);assert.equal((stack.fact(old) as any).profile.state.frequency,1);assert.equal((stack.fact(replacement) as any).profile.state.frequency,2);return call('dream-reconcile',{target:old,replacement,kind:'challenge',rationale:'New conditions challenge the old blanket rule',sources:['m-3']});
 case 5:assert.ok((stack.fact(old) as any).relations.some((r:any)=>r.kind==='challenge'));return call('dream-reconcile',{target:old,replacement,kind:'supersedes',rationale:'Owner explicitly changed the current rule, preserving old rationale/history',sources:['m-3']});
 case 6:assert.equal(s.search('apples',1)[0].id,replacement);return call('dream-reconcile',{target:old,replacement,kind:'exception',rationale:'Hardy cultivars are the stated exception',sources:['m-3']});
 default:return finish();
 }}}});
 const restarted=new MemoryStack(new RememberStore(t.root));assert.equal(restarted.fact(old).text,'Winter apples require cold storage');assert.equal(restarted.fact(old).sources[0].source,'m-1');assert.equal(restarted.fact(old).relations.length,3);
 const p=s.preview('source','m-3');s.forget('source','m-3',p.receipt);assert.equal(restarted.fact(old).relations.length,0);assert.equal(s.search('apples',1)[0].id,old);assert.throws(()=>restarted.fact(replacement),/missing/i);
}));
test('Dream refuses publication before search, then creates connected doc/fact/core records',()=>fixture(async(t,s,stack)=>{
 let step=0,fact='';const candidate={text:'Winter apples need cold storage',subject:'owner',type:'statement',qualifier:'Except hardy cultivars; heat spoils them',sources:[{id:'m-1',quote:s.source('m-1').content}],relations:[]};
 await dreamMemory({tools:t,guidance:'fixture',provider:{async next(input){
  const last=step?JSON.parse(input.history.at(-1)!.content).result:undefined;
  switch(step++){
   case 0:return call('dream-publish',{path:'new.md',revision:'',content:'# Apples\nCold storage',sources:['m-1'],facts:[]});
   case 1:assert.equal(last.ok,false);assert.match(last.error,/search/i);return search();
   case 2:assert.equal(last.ok,true);return call('dream-fact',{candidate});
   case 3:assert.equal(last.ok,true);assert.equal(last.data.fact_ids.length,1);fact=String(s.search('winter apples',20).find(r=>r.kind==='memory')!.id);return call('dream-publish',{path:'new.md',revision:'',content:'# Apples\nCold storage because heat spoils them',sources:['m-1'],facts:[fact]});
   case 4:assert.equal(last.ok,true,JSON.stringify(last));return call('dream-write',{view:'core',revision:0,content:'Cold storage matters; see Cortex new.md.',sources:['m-1']});
   case 5:assert.equal(last.ok,true);return call('dream-link',{view:'core',documents:['new.md'],facts:[fact],sources:['m-1']});
   default:assert.equal(last.ok,true);return finish();
  }
 }}});
 const links=(stack as any).links();assert.deepEqual((stack.read('core').links as any).documents,['new.md']);assert.deepEqual(s.search('apples',1)[0].documents.map(doc=>doc.path),['new.md']);assert.equal(links[0].view,'core');assert.deepEqual(links[0].documents,['new.md']);assert.deepEqual(links[0].facts,[fact]);assert.deepEqual((stack as any).documents()[0].facts,[fact]);
 const p=s.preview('source','m-1');s.forget('source','m-1',p.receipt);await assert.rejects(readFile(join(t.root,'data/cortex/new.md')));assert.equal((stack as any).links().length,0);
}));
