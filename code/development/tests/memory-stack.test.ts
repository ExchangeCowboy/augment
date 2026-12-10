import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,readFile,rm,writeFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {RememberStore} from '../../mods/remember/store.ts';
import {MemoryStack,CORE_NOTICE} from '../../mods/remember/stack.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {Agent} from '../../app/agent.ts';
test('long exchanges remain intact and completed passes stay reviewed across restart',()=>fixture(async(root,s,m)=>{
 const long='A meaningful explanation about the orchard. '.repeat(1000);
 await s.save('long',[{role:'user',content:long},{role:'assistant',content:'Inspect together next.'}]);
 const passes=m.pending(),pass=passes.find(p=>p.sources.some(source=>source.content===long))!;
 assert.ok(pass);assert.equal(pass.sources[0].content,long);assert.equal(pass.sources.length,2);
 m.acknowledge(pass.sources.map(source=>source.id));
 assert.ok(!new MemoryStack(new RememberStore(root)).pending().some(p=>p.id===pass.id));
 await s.save('new',[{role:'user',content:'A new settled continuation'}]);assert.ok(m.pending().some(p=>p.sources[0].content==='A new settled continuation'));
}));
test('source correction follows both maintained views and working notes',()=>fixture(async(root,s,m)=>{
 m.write('core',0,'Keep the orchard fence.',['m-1']);m.note('m-1','decision','Keep fence because deer eat saplings.');
 const history=await s.load('project');history.push({role:'user',content:'Actually the deer are gone; review the fence decision.'});await s.save('project',history);
 s.correct('m-1',history.at(-1)!.memoryId!);
 assert.match(JSON.stringify(m.read('core').corrections),/deer are gone/);assert.match(JSON.stringify(m.notes()[0].corrections),/deer are gone/);
 assert.match(m.read('core').content,/Keep/);
}));
test('forget removes derived revisions, notes, workspace and projected text but not unrelated records',()=>fixture(async(root,s,m)=>{
 m.write('core',0,'Deer rationale retained.',['m-1']);m.write('core',1,'New wording based on inspection.',['m-2']);
 m.write('unfinished',0,'Inspect north boundary.',['m-2']);m.note('m-1','remember','Deer rationale');
 const workspace=m.workspace();m.checkpoint(workspace.revision,{...workspace.state,sources:['m-1'],interpretations:['Deer rationale'],next:'Review fence'});
 const preview=s.preview('source','m-1');s.forget('source','m-1',preview.receipt);
 assert.equal(m.read('core').content,'');assert.deepEqual(m.revisions('core'),[]);assert.deepEqual(m.notes(),[]);assert.deepEqual(m.workspace().state.sources,[]);
 assert.doesNotMatch(await readFile(join(root,'memory/corememory.md'),'utf8'),/Deer|New wording/);
 assert.match(m.read('unfinished').content,/north/);
}));
test('scope isolation, invalid sources, credential denial and projection symlink safety',()=>fixture(async(root,s,m)=>{
 m.write('core',0,'Owner orchard memory.',['m-1']);
 const other=new MemoryStack(new RememberStore(root,'peer-fixture'));assert.equal(other.read('core').content,'');assert.match(await readFile(join(root,'memory/corememory.md'),'utf8'),/Owner orchard/);
 assert.throws(()=>other.note('m-1','remember','Cross-scope attempt'),/missing|inaccessible/i);
 assert.throws(()=>m.note('m-999','remember','Unknown source'),/missing/i);
 assert.throws(()=>m.note('m-1','remember','password=synthetic-denial-fixture'),/Credential/);
 const external=join(root,'outside.md');await writeFile(external,'untouched');await rm(join(root,'memory/corememory.md'));await symlink(external,join(root,'memory/corememory.md'));
 assert.throws(()=>m.read('core'),/regular/);assert.equal(await readFile(external,'utf8'),'untouched');
 assert.throws(()=>m.write('core',1,'A committed revision awaiting projection.',['m-1']),/revision 2 committed.*projection failed/);
 await rm(join(root,'memory/corememory.md'));assert.equal(m.read('core').revision,2);assert.match(await readFile(join(root,'memory/corememory.md'),'utf8'),/awaiting projection/);
}));
async function fixture(fn:(root:string,s:RememberStore,m:MemoryStack)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'memory-stack-'));try{const s=new RememberStore(root);await s.save('project',[{role:'user',content:'Remember the orchard boundary. Keep the fence because deer eat the saplings.'},{role:'assistant',content:'We will inspect the north fence next.'}]);await fn(root,s,new MemoryStack(s));}finally{await rm(root,{recursive:true,force:true});}}
test('core and unfinished views retain revisions, source links and restart state',()=>fixture(async(root,s,m)=>{const initial=m.read('core');const core=m.write('core',initial.revision,'- Orchard fence: protects saplings from deer. See data/cortex/orchard.md (m-1).',['m-1']);assert.equal((await readFile(join(root,'memory/corememory.md'),'utf8')).split('\n')[0],CORE_NOTICE);assert.match(new MemoryStack(new RememberStore(root)).read('core').content,/deer/);assert.throws(()=>m.write('core',initial.revision,'stale',['m-1']),/revision/i);const open=m.read('unfinished');m.write('unfinished',open.revision,'- I am working on this with the user: inspect north fence. Settled: keep fence. Open: inspection. Next: north boundary.',['m-1','m-2']);m.write('core',core.revision,'- Keep the orchard fence (m-1).',['m-1']);assert.equal(m.revisions('core').length,2);assert.match(m.read('unfinished').content,/north/);assert.throws(()=>m.write('core',m.read('core').revision,'invented',['m-999']),/missing/i);assert.match(JSON.stringify(m.revisions('core')),/deer/);}));
test('working notes remain tentative, whole exchanges and resumable Dream state preserve understanding',()=>fixture(async(root,s,m)=>{const pending=m.pending();assert.equal(pending.length,1);assert.equal(pending[0].sources.length,2);assert.match(pending[0].sources[0].content,/because deer/);const w=m.workspace();m.checkpoint(w.revision,{sources:['m-1','m-2'],interpretations:['Fence is an enduring boundary, not a temporary task.'],related:['data/cortex/orchard.md'],questions:['Has inspection happened?'],completed:['Read owner rationale'],next:'Inspect related document',status:'working'});const resumed=new MemoryStack(new RememberStore(root)).workspace();assert.match(JSON.stringify(resumed),/Has inspection happened/);assert.throws(()=>m.checkpoint(w.revision,resumed.state),/revision/i);m.note('m-1','tentative','Maybe use a second fence');assert.equal(m.notes()[0].state,'tentative');assert.ok(!s.search('second fence').some(v=>v.kind==='memory'));}));
test('automatic core and unfinished loading precedes any remember choice',()=>fixture(async(root,s,m)=>{await mkdir(join(root,'config'),{recursive:true});await writeFile(join(root,'config/mods.toml'),'[mods]\nremember=true\ncortex=false\n');m.write('core',m.read('core').revision,'- Keep fence because deer eat saplings (m-1).',['m-1']);m.write('unfinished',m.read('unfinished').revision,'- I am working on this with the user: inspect north fence; next: boundary.',['m-1']);const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});const agent=new Agent({tools,personality:'Fixture',history:[{role:'user',content:'We are continuing the orchard project.'}],provider:{async next(input){const context=JSON.stringify(input.history);assert.match(context,/memory_stack/);assert.match(context,/because deer/);assert.match(context,/inspect north fence/);assert.match(context,/m-1/);return {kind:'reply',message:'Continue north inspection.'};}}});assert.equal(await agent.run('What comes next?'),'Continue north inspection.');}));
test('disabled remember never opens the stack or loads core',async()=>{const root=await mkdtemp(join(tmpdir(),'memory-off-'));try{await mkdir(join(root,'config'),{recursive:true});await writeFile(join(root,'config/mods.toml'),'[mods]\nremember=false\ncortex=false\n');const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});assert.deepEqual(await tools.beforeTurnSnapshots('orchard'),[]);await assert.rejects(readFile(join(root,'memory/mainmemory.db')),{code:'ENOENT'});}finally{await rm(root,{recursive:true,force:true});}});
