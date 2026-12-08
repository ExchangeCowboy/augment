import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {parseAction} from '../../app/providers/protocol.ts';
function fixture(){const root=mkdtempSync(join(tmpdir(),'experimental-'));mkdirSync(join(root,'skills'));mkdirSync(join(root,'identity'));for(const name of ['user','augment','soul'])writeFileSync(join(root,'identity',name+'.md'),'Synthetic fixture');mkdirSync(join(root,'config'));writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=5\n');writeFileSync(join(root,'config/mods.toml'),'[mods]\ncortex=true\nload-skill=true\nclock=true\n');const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:root});return {root,tools,close:()=>rmSync(root,{recursive:true,force:true})};}
test('ordinary tool dispatch has no guide gate across owner turns; explicit reading remains real',async()=>{const f=fixture();try{
 for(let i=0;i<2;i++){f.tools.beginTurn();const r=await f.tools.execute('clock',{action:'sample'});assert.equal(r.ok,true,r.error);assert.equal(f.tools.loaded.size,0);}
 assert.equal((await f.tools.execute('load-skill',{name:'clock-use'})).ok,true);assert.ok(f.tools.loaded.has('clock-use'));
 assert.doesNotMatch(JSON.stringify(f.tools.specs()),/Required before execution|Reload after guide/);
 f.tools.beginTurn();f.tools.settings['load-skill']=false;assert.equal((await f.tools.execute('clock',{action:'sample'})).ok,true);
}finally{f.close();}});
test('combined Cortex ignores every irrelevant declared field through wire and dispatcher',async()=>{const f=fixture();try{
 const specs=f.tools.specs();assert.ok(specs.some(s=>s.name==='cortex'));assert.ok(!specs.some(s=>/^cortex-/.test(s.name)));
 const all={query:{ignored:true},path:['ignored'],content:false,revision:{ignored:true},old_text:null,new_text:[],start_line:'bad',start_column:'bad'};
 async function call(active:any){const args={...all,...active};const action:any=parseAction(JSON.stringify({action:{kind:'tool',tool:'cortex',arguments:args}}),specs);const r:any=await f.tools.execute(action.tool,action.arguments);assert.equal(r.ok,true,r.error);return r.data;}
 await call({action:'create',path:'a.md',content:'Amber Finch'});
 assert.equal((await call({action:'search',query:'Amber Finch'})).matches.length,1);
 const read=await call({action:'read',path:'a.md',start_line:1,start_column:1});assert.equal(read.content,'Amber Finch');
 const updated=await call({action:'update',path:'a.md',revision:read.revision,old_text:'Amber Finch',new_text:'Silver Heron'});
 assert.ok(updated.previous_path);assert.equal(readFileSync(join(f.root,'data/cortex',updated.previous_path),'utf8'),'Amber Finch');
 f.tools.beginTurn();assert.equal((await f.tools.execute('cortex',{action:'read',path:'a.md'})).ok,true);assert.equal(f.tools.loaded.size,0);
 for(const args of [{action:'bad'},{action:'constructor'},{action:'create',path:'bad.md'},{action:'create',path:'../escape.md',content:'bad'},{action:'read',path:'a.md',start_line:0},{action:'search',query:''},{action:'update',path:'a.md',revision:read.revision,old_text:'Silver Heron',new_text:'bad'},{action:'update',path:'a.md',revision:updated.revision,old_text:'',new_text:'bad'},{action:'create',path:'bad.md',content:'bad',unknown:true}])assert.equal((await f.tools.execute('cortex',args)).ok,false,JSON.stringify(args));
 assert.equal(existsSync(join(f.root,'data/cortex/bad.md')),false);assert.equal(readFileSync(join(f.root,'data/cortex/a.md'),'utf8'),'Silver Heron');
 writeFileSync(join(f.root,'config/augment.toml'),'[access]\nlevel=1\n');for(const args of [{action:'read',path:'a.md'},{action:'search',query:'Silver'},{action:'create',path:'denied.md',content:'bad'},{action:'update',path:'a.md',revision:updated.revision,old_text:'Silver Heron',new_text:'bad'}]){const r=await f.tools.execute('cortex',args);assert.equal(r.ok,false);assert.match(r.error!,/Access|scope/);}
}finally{f.close();}});
test('combined Cortex preserves group and individual disabled choices',async()=>{for(const [file,body] of [['cortex.toml','enabled=false\nautomatic=false\n'],['cortex-read.toml','enabled=false\n']]){const f=fixture();try{writeFileSync(join(f.root,'config',file),body);const tools=new Tools({skills:f.tools.skills,cwd:f.root});const denied=await tools.execute('cortex',{action:'read',path:'a.md'});assert.equal(denied.ok,false);assert.match(denied.error!,/disabled/);if(file==='cortex.toml')assert.equal(tools.specs().some(s=>s.name==='cortex'),false);}finally{f.close();}}});

test('remember soul proposals need no guide but remain source-backed review-only',async()=>{const f=fixture();try{
 writeFileSync(join(f.root,'config/mods.toml'),'[mods]\nremember=true\nload-skill=false\n');
 writeFileSync(join(f.root,'config/remember.toml'),'enabled=true\nsoul_updates=true\n');
 const original='# Soul\n<!-- remember:managed:start -->\nPrior.\n<!-- remember:managed:end -->\n';writeFileSync(join(f.root,'identity/soul.md'),original);
 const tools=new Tools({skills:f.tools.skills,cwd:f.root});const {RememberStore}=await import('../../mods/remember/store.ts');const {propose,review}=await import('../../mods/remember/identity.ts');
 const store=new RememberStore(f.root);await store.save('s',[{role:'user',content:'Be patient.'}]);const id=propose(tools,'soul','Patient.',['m-1']);assert.ok(id);assert.equal(review(tools).length,1);assert.equal(readFileSync(join(f.root,'identity/soul.md'),'utf8'),original);assert.equal(tools.loaded.size,0);
}finally{f.close();}});
