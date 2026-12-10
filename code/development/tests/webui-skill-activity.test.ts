import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {publishSkill,captureReview} from '../../app/skill-learning.ts';
const stock=resolve('.');
test('WebUI reports actual background review lifecycle without marking the conversation turn busy',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-review-busy-'));let server:Awaited<ReturnType<typeof startWebUI>>|undefined,job:any,release!:()=>void;
 try{
  await initializeData(stock,root);await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');await writeFile(join(root,'config/mods.toml'),'[mods]\nedit-file=true\nremember=false\n');
  server=await startWebUI({root:stock,dataRoot:root,port:0,config:await loadConfig(join(root,'config/augment.toml'))});
  const response=await fetch(server.url+'/api/sessions',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({title:'Synthetic review lifecycle'})});const {id}=await response.json() as any;
  const tools=new Tools({skills:new Skills(join(root,'skills'),''),cwd:join(root,'workspace')});
  const {startReview}=await import('../../app/skill-learning.ts');let started!:()=>void;const entered=new Promise<void>(r=>started=r),held=new Promise<void>(r=>release=r);
  job=startReview({tools,session:id,history:[],factory:()=>({async next(){started();await held;return {kind:'reply',message:'{"changes":[]}'};},async close(){release();}}),notice:()=>assert.fail(),failure:()=>assert.fail()});await entered;
  const get=async(path:string)=>(await fetch(server!.url+path)).json() as Promise<any>;
  const during=await get('/api/sessions');assert.equal(during.work.backgroundReviews,1);assert.equal(during.work.working,true);assert.equal(during.sessions[0].busy,false);assert.equal(during.sessions[0].backgroundReview,true);
  assert.equal((await get('/api/sessions/'+id)).backgroundReview,true);
  assert.deepEqual(await get('/api/memory-map/activity'),{working:false},'decorative map follows foreground owner work, not this held background review');
  release();await job.done;assert.equal((await get('/api/sessions')).work.working,false);assert.equal((await get('/api/sessions/'+id)).backgroundReview,false);
 }finally{release?.();await job?.done;await server?.close();await rm(root,{recursive:true,force:true});}
});
test('quiet background failures persist safely in Activity, not chat, across reconnect and restart',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-review-activity-'));let server:Awaited<ReturnType<typeof startWebUI>>|undefined;let calls=0;
 try{
  await initializeData(stock,root);await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nedit-file=true\nremember=false\n');
  const start=async()=>startWebUI({root:stock,dataRoot:root,port:0,config:await loadConfig(join(root,'config/augment.toml')),providerFactory:()=>({async next(){calls++;throw Error('HTTP 401 token=PRIVATE_SENTINEL payload=PRIVATE_PAYLOAD');}})});
  server=await start();const response=await fetch(server.url+'/api/sessions',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({title:'Synthetic failure Activity'})});const {id}=await response.json() as {id:string};
  const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});tools.sessionId=id;captureReview(tools,[{role:'user',content:'Synthetic pending evidence'}]);
  let data:any;for(let n=0;n<85;n++){data=await(await fetch(server.url+'/api/sessions/'+id)).json();if(data.activity.some((r:any)=>r.name==='Background skill review'))break;await new Promise(r=>setTimeout(r,250));}
  assert.equal(calls,1);const row=data.activity.find((r:any)=>r.name==='Background skill review');assert.ok(row);assert.equal(row.status,'failed');assert.match(row.output,/HTTP 401/);assert.match(row.output,/later activity or launch/);assert.deepEqual(data.history,[]);assert.equal(data.error,null);assert.doesNotMatch(JSON.stringify(data),/PRIVATE_SENTINEL|PRIVATE_PAYLOAD/);
  await server.close();server=await start();const again=await(await fetch(server.url+'/api/sessions/'+id)).json() as any;assert.deepEqual(again.activity,data.activity);assert.equal(calls,1,'reconnect must not replay a review');
 }finally{await server?.close();await rm(root,{recursive:true,force:true});}
});
test('seven real skill receipts are inspectable in Activity and survive reconnect/restart without duplicates',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-skill-activity-'));let server:Awaited<ReturnType<typeof startWebUI>>|undefined;
 try{
  await initializeData(stock,root);await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nedit-file=true\nremember=false\n');
  const start=async()=>startWebUI({root:stock,dataRoot:root,port:0,config:await loadConfig(join(root,'config/augment.toml'))});
  server=await start();const response=await fetch(server.url+'/api/sessions',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({title:'Synthetic Activity'})});assert.equal(response.status,201);const {id}=await response.json() as {id:string};
  const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});
  for(let i=0;i<7;i++)assert.ok(await publishSkill(tools,id,'synthetic-'+i,undefined,`---\nname: synthetic-${i}\ndescription: Synthetic fixture\n---\nTest-only instruction ${i}.\n`,new AbortController().signal));
  const get=async()=>{const r=await fetch(server!.url+'/api/sessions/'+id);assert.equal(r.status,200);return await r.json() as any;};
  const first=await get();assert.equal(first.activity.filter((r:any)=>r.name.startsWith('Created skill:')).length,7);assert.equal(new Set(first.activity.map((r:any)=>r.id)).size,7);assert.deepEqual(first.history,[]);
  assert.deepEqual((await get()).activity,first.activity);
  const {ActivityStore,skillActivity}=await import('../../app/webui/activity.ts');
  const store=new ActivityStore(join(root,'memory/webui/activity.db'));
  const receipt={id:'stable-receipt',action:'Created',name:'stable',summary:'Saved fixture'};
  store.appendOnce(id,skillActivity(receipt));
  store.save(id,Array.from({length:100},(_,i)=>({id:'later-'+i,name:'clock',input:'',output:'fixture',status:'completed' as const})));
  store.appendOnce(id,skillActivity(receipt));assert.equal(store.get(id).some(r=>r.id==='skill:stable-receipt'),false,'evicted notices must not resurface on reconnect');store.close();
  await server.close();server=await start();assert.deepEqual((await get()).activity.map((r:any)=>r.id),Array.from({length:100},(_,i)=>'later-'+i));
 }finally{await server?.close();await rm(root,{recursive:true,force:true});}
});
