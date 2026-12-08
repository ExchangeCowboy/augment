import {test} from 'node:test';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,readdirSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {parseAction} from '../../app/providers/protocol.ts';
function fixture(){const root=mkdtempSync(join(tmpdir(),'cortex-delete-'));mkdirSync(join(root,'config'));writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n');writeFileSync(join(root,'config/mods.toml'),'[mods]\ncortex=true\nload-skill=false\n');const tools=new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:root});return {root,tools,close:()=>rmSync(root,{recursive:true,force:true})};}
async function call(tools:Tools,args:any){const r:any=await tools.execute('cortex',args);assert.equal(r.ok,true,r.error);return r.data;}
test('delete selected action ignores declared inactive fields, retains full revision and disappears from search/read',async()=>{const f=fixture();try{
 const content='# Delete fixture\nAmber Finch delete marker.\n'+'Long text\n'.repeat(500);await call(f.tools,{action:'create',path:'fixture.md',content});const read=await call(f.tools,{action:'read',path:'fixture.md'});assert.equal(read.partial,true);
 const args={action:'delete',path:'fixture.md',revision:read.revision,query:{ignored:true},content:[],old_text:false,new_text:null,start_line:'ignored',start_column:{ignored:true}};
 const parsed:any=parseAction(JSON.stringify({action:{kind:'tool',tool:'cortex',arguments:args}}),f.tools.specs());const result=await call(f.tools,parsed.arguments);
 assert.equal(result.deleted,true);assert.equal(result.revision,read.revision);assert.match(result.previous_path,/^\.revisions\/[a-f0-9-]+\.md$/);assert.equal(readFileSync(join(f.root,'data/cortex',result.previous_path),'utf8'),content);assert.equal(existsSync(join(f.root,'data/cortex/fixture.md')),false);
 assert.equal((await call(f.tools,{action:'search',query:'Amber Finch'})).matches.length,0);const missing=await f.tools.execute('cortex',{action:'read',path:'fixture.md'});assert.equal(missing.ok,false);assert.equal(f.tools.loaded.size,0);
 const second=await f.tools.execute('cortex',{action:'delete',path:'fixture.md',revision:read.revision});assert.equal(second.ok,false);assert.match(second.error!,/does not exist/);assert.equal(readFileSync(join(f.root,'data/cortex',result.previous_path),'utf8'),content);
}finally{f.close();}});
test('delete invalid active arguments, stale revision and access/path/symlink denial leave documents/history untouched',async()=>{const f=fixture();try{
 const created=await call(f.tools,{action:'create',path:'fixture.md',content:'Original'});const updated=await call(f.tools,{action:'update',path:'fixture.md',revision:created.revision,old_text:'Original',new_text:'Newer'});const prior=readFileSync(join(f.root,'data/cortex',updated.previous_path),'utf8');
 for(const args of [{action:'delete',path:'fixture.md'},{action:'delete',path:'fixture.md',revision:'bad'},{action:'delete',revision:updated.revision},{action:'delete',path:'fixture.md',revision:created.revision},{action:'delete',path:'../escape.md',revision:updated.revision},{action:'delete',path:updated.previous_path,revision:created.revision},{action:'delete',path:'fixture.md',revision:updated.revision,force:true},{action:'delete',path:['fixture.md'],revision:updated.revision}]){const r=await f.tools.execute('cortex',args);assert.equal(r.ok,false,JSON.stringify(args));assert.equal(readFileSync(join(f.root,'data/cortex/fixture.md'),'utf8'),'Newer');assert.equal(readFileSync(join(f.root,'data/cortex',updated.previous_path),'utf8'),prior);}
 const outside=join(f.root,'outside.md');writeFileSync(outside,'Outside');symlinkSync(outside,join(f.root,'data/cortex/link.md'));assert.equal((await f.tools.execute('cortex',{action:'delete',path:'link.md',revision:updated.revision})).ok,false);assert.equal(readFileSync(outside,'utf8'),'Outside');
 writeFileSync(join(f.root,'config/augment.toml'),'[access]\nlevel=1\n');const denied=await f.tools.execute('cortex',{action:'delete',path:'fixture.md',revision:updated.revision});assert.equal(denied.ok,false);assert.match(denied.error!,/Access|scope/);assert.equal(readFileSync(join(f.root,'data/cortex/fixture.md'),'utf8'),'Newer');assert.ok(!readdirSync(join(f.root,'data/cortex')).some(n=>n.endsWith('.lock')||n.endsWith('.tmp')));
}finally{f.close();}});

for(const mode of ['changed','recreated'] as const)test('delete preserves concurrent '+mode+' document at rename boundary',async()=>{const f=fixture(),rename=fs.renameSync;try{
 const created=await call(f.tools,{action:'create',path:'fixture.md',content:'Original'});const active=join(f.root,'data/cortex/fixture.md');let intercepted=false;
 fs.renameSync=((from:any,to:any)=>{if(String(from)===active){intercepted=true;if(mode==='changed')writeFileSync(active,'Newer');rename(from,to);if(mode==='recreated')writeFileSync(active,'Newer');return;}return rename(from,to);}) as typeof fs.renameSync;syncBuiltinESMExports();
 const result=await f.tools.execute('cortex',{action:'delete',path:'fixture.md',revision:created.revision});assert.equal(intercepted,true);assert.equal(result.ok,false);assert.match(result.error!,/changed|conflicted|recreated/);assert.equal(readFileSync(active,'utf8'),'Newer');
 const history=join(f.root,'data/cortex/.revisions');const files=readdirSync(history);assert.equal(files.length,mode==='recreated'?1:0);if(mode==='recreated')assert.equal(readFileSync(join(history,files[0]),'utf8'),'Original');assert.ok(!existsSync(active+'.lock'));
}finally{fs.renameSync=rename;syncBuiltinESMExports();f.close();}});
test('delete refuses symlinked revision history without removing the active document',async()=>{const f=fixture();try{
 const created=await call(f.tools,{action:'create',path:'fixture.md',content:'Original'});const outside=join(f.root,'outside');mkdirSync(outside);symlinkSync(outside,join(f.root,'data/cortex/.revisions'));
 const result=await f.tools.execute('cortex',{action:'delete',path:'fixture.md',revision:created.revision});assert.equal(result.ok,false);assert.match(result.error!,/symlink/);assert.equal(readFileSync(join(f.root,'data/cortex/fixture.md'),'utf8'),'Original');assert.deepEqual(readdirSync(outside),[]);
}finally{f.close();}});
