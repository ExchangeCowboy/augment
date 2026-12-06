import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {Agent} from '../../app/agent.ts';
import {actionSchema,parseAction} from '../../app/providers/protocol.ts';
test('offline provider uses real dispatch in create search read update order and restricted access denies all four',async()=>{
 const f=fixture();let step=0,revision='';try{
  const ops=['create','search','read','update'];
  const agent=new Agent({tools:f.tools,personality:'Synthetic fixture; no live model.',provider:{async next(input){
   if(step>0){const last=JSON.parse(input.history.at(-1)!.content);assert.equal(last.ok,true,last.error);if(step===6)revision=last.data.revision;}
   if(step===8)return {kind:'reply',message:'verified'};
   const op=ops[Math.floor(step/2)],load=step++%2===0;
   const args=load?{name:`cortex-${op}-use`}:op==='create'?{path:'provider.md',content:'# Provider\nAmber Finch\n'}:op==='search'?{query:'Amber Finch'}:op==='read'?{path:'provider.md',start_line:null,start_column:null}:{path:'provider.md',revision,old_text:'Amber Finch',new_text:'Silver Heron'};
   return parseAction(JSON.stringify({action:{kind:'tool',tool:load?'load-skill':`cortex-${op}`,arguments:args}}),input.tools);
  }}});
  assert.equal(await agent.run('Maintain the synthetic reference'),'verified');assert.match(revision,/^[a-f0-9]{64}$/);assert.match(readFileSync(join(f.root,'data/cortex/provider.md'),'utf8'),/Silver Heron/);
  writeFileSync(join(f.root,'config/augment.toml'),'[access]\nlevel=1\n');
  for(const [op,args] of Object.entries({create:{path:'denied.md',content:'denied'},search:{query:'Silver'},read:{path:'provider.md'},update:{path:'provider.md',revision,old_text:'Silver Heron',new_text:'denied'}})){
   assert.equal((await f.tools.execute('load-skill',{name:`cortex-${op}-use`})).ok,true);
   const r=await f.tools.execute(`cortex-${op}`,args);assert.equal(r.ok,false);assert.match(r.error!,/Access|scope/);
  }
  assert.equal(existsSync(join(f.root,'data/cortex/denied.md')),false);assert.match(readFileSync(join(f.root,'data/cortex/provider.md'),'utf8'),/Silver Heron/);
 }finally{f.close();}
});
const fields:Record<string,string[]>={create:['path','content'],search:['query'],read:['path','start_line','start_column'],update:['path','revision','old_text','new_text']};
function fixture(){const root=mkdtempSync(join(tmpdir(),'cortex-focused-'));mkdirSync(join(root,'skills'));mkdirSync(join(root,'config'));writeFileSync(join(root,'config/mods.toml'),'[mods]\ncortex=true\nload-skill=true\n');const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:root});return {root,tools,close:()=>rmSync(root,{recursive:true,force:true})};}
test('four registered Cortex schemas advertise only operation fields through strict provider conversion',()=>{
 const f=fixture();try{
  const specs=f.tools.specs();assert.equal(specs.some(s=>s.name==='cortex'),false);
  for(const [op,keys] of Object.entries(fields)){
   const spec=specs.find(s=>s.name===`cortex-${op}`);assert.ok(spec,op);assert.equal(spec.usageSkill,`cortex-${op}-use`);
   const params:any=spec.parameters;assert.deepEqual(Object.keys(params.properties),keys);assert.deepEqual(params.required,op==='read'?['path']:keys);assert.equal(params.additionalProperties,false);
   const wire=actionSchema([spec]).properties.action.anyOf[1].properties.arguments;assert.deepEqual(Object.keys(wire.properties),keys);assert.deepEqual(wire.required,keys);
  }
  const decoded=parseAction(JSON.stringify({action:{kind:'tool',tool:'cortex-read',arguments:{path:'a.md',start_line:null,start_column:null}}}),specs);assert.deepEqual((decoded as any).arguments,{path:'a.md'});
  assert.throws(()=>parseAction(JSON.stringify({action:{kind:'tool',tool:'cortex-create',arguments:{path:'a.md',content:'text',query:''}}}),specs));
 }finally{f.close();}
});
test('focused dispatch gates each operation independently and performs revision-backed create search read update',async()=>{
 const f=fixture();try{
  const args:Record<string,any>={create:{path:'a.md',content:'# Reference\nAmber Finch\n'},search:{query:'Amber Finch'},read:{path:'a.md'},update:{path:'a.md',revision:'0'.repeat(64),old_text:'Amber Finch',new_text:'Silver Heron'}};
  for(const op of Object.keys(fields)){const r=await f.tools.execute(`cortex-${op}`,args[op]);assert.equal(r.ok,false);assert.match(r.error!,new RegExp(`cortex-${op}-use`));}assert.equal(existsSync(join(f.root,'data/cortex')),false);
  assert.equal((await f.tools.execute('load-skill',{name:'cortex-create-use'})).ok,true);
  assert.equal((await f.tools.execute('cortex-create',args.create)).ok,true);assert.equal((await f.tools.execute('cortex-create',args.create)).ok,false);
  assert.equal((await f.tools.execute('cortex-search',args.search)).ok,false);
  for(const op of ['search','read','update']){
   assert.equal((await f.tools.execute('load-skill',{name:`cortex-${op}-use`})).ok,true);
   if(op==='update'){const read:any=await f.tools.execute('cortex-read',args.read);args.update.revision=read.data.revision;}
   const r:any=await f.tools.execute(`cortex-${op}`,args[op]);assert.equal(r.ok,true,r.error);
   if(op==='search')assert.match(JSON.stringify(r.data),/Amber Finch/);
   if(op==='update'){assert.ok(r.data.previous_path);assert.match(readFileSync(join(f.root,'data/cortex',r.data.previous_path),'utf8'),/Amber Finch/);}
   assert.equal((await f.tools.execute(`cortex-${op}`,{...args[op],action:op})).ok,false);
  }
  assert.match(readFileSync(join(f.root,'data/cortex/a.md'),'utf8'),/Silver Heron/);
  assert.equal((await f.tools.execute('cortex-update',args.update)).ok,false);
  f.tools.beginTurn();assert.equal((await f.tools.execute('cortex-read',args.read)).ok,false);
  f.tools.settings['load-skill']=false;assert.equal((await f.tools.execute('cortex-read',args.read)).ok,false);
 }finally{f.close();}
});
