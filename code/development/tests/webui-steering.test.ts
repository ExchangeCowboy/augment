import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
const root=resolve(import.meta.dirname,'../..');
const wait=async(f:()=>Promise<any>)=>{for(let i=0;i<250;i++){const v=await f();if(v)return v;await new Promise(r=>setTimeout(r,20));}throw Error('Offline condition did not settle');};
test('native foreground steering cancels safely, preserves ordered context, private prompts and durable completion',async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-steering-'));let web:any,calls=0;const seen:any[]=[];let releaseRace!:()=>void;const raceHold=new Promise<void>(r=>releaseRace=r);
 try{
  await initializeData(root,data);
  await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  await writeFile(join(data,'config/mods.toml'),'[mods]\nload-skill=true\nrun-command=true\nremember=true\nvault=true\n');
  await writeFile(join(data,'config/augment.toml'),'webui=true\n[access]\nlevel=5\n[onboarding]\nfirst_run=false\n[skill_learning]\nbackground=false\nforeground=true\n');
  const config=await loadConfig(join(data,'config/augment.toml'));
  const start=()=>startWebUI({root,dataRoot:data,port:0,config,providerFactory:()=>({async next(input:any){
   calls++;const query=input.history.findLast((e:any)=>e.role==='user')?.content;seen.push(input.history.map((e:any)=>({...e})));
   const tools=input.history.filter((e:any)=>e.role==='tool').map((e:any)=>JSON.parse(e.content));
   if(query==='tool goal'&&!tools.some((e:any)=>e.name==='run-command')){
    if(!tools.some((e:any)=>e.name==='load-skill'&&e.data?.name==='command-runner-use'))return {kind:'tool' as const,tool:'load-skill',arguments:{name:'command-runner-use'}};
    return {kind:'tool' as const,tool:'run-command',arguments:{command:'printf once >> steering-effect; sleep 30; printf duplicate >> steering-effect',goal:'offline cancellation',timeout_ms:60000}};
   }
   if(query==='private goal')return {kind:'tool' as const,tool:'vault',arguments:{action:'add',type:'local',friendlyname:'Offline steering fixture'}};
   if(query==='race original')await raceHold;
   if(query?.startsWith('hold')||query==='fail'){
    await new Promise<void>(r=>{if(input.signal.aborted)r();else input.signal.addEventListener('abort',()=>setTimeout(r,60),{once:true});});
    if(query==='fail')throw Error('Synthetic interrupted failure');
   }
   return {kind:'reply' as const,message:'Reply to '+query};
  }})});
  web=await start();
  const api=async(path:string,value?:any)=>{const r=await fetch(web.url+path,{method:value?'POST':'GET',headers:{Origin:web.url,'Content-Type':'application/json'},...(value?{body:JSON.stringify(value)}:{})});return {status:r.status,data:await r.json() as any};};
  const create=async()=> (await api('/api/sessions',{title:'Offline steering'})).data.id;
  const send=(id:string,message:string)=>api('/api/sessions/'+id+'/turn',{message});
  const detail=(id:string)=>api('/api/sessions/'+id);
  const done=(id:string)=>wait(async()=>{const d=(await detail(id)).data;return !d.busy&&d;});
  const id=await create();assert.equal((await send(id,'hold original goal')).status,202);
  await wait(async()=>seen.some(h=>h.some((e:any)=>e.content==='hold original goal')));
  assert.equal((await api('/api/memory-map/activity')).data.working,true);
  const before=calls;await new Promise(r=>setTimeout(r,100));await api('/api/memory-map/activity');assert.equal(calls,before,'activity observation must not wake a provider');
  const first=await send(id,'hold add IP 192.0.2.8');assert.equal(first.status,202);assert.equal(first.data.steering,true);
  assert.equal((await api('/api/memory-map/activity')).data.working,true,'redirect must not create a false idle gap');
  assert.equal((await send(id,'use port 9007 too')).status,202);
  const final=await done(id);assert.equal(final.error,null);assert.deepEqual(final.history.filter((e:any)=>e.role==='user').map((e:any)=>e.content),['hold original goal','hold add IP 192.0.2.8','use port 9007 too']);
  assert.equal((await api('/api/memory-map/activity')).data.working,false);
  assert.ok(seen.at(-1).some((e:any)=>e.content.includes('Retain the original goal')));
  // Cancellation settles the native command, retaining its partial effect once.
  const tool=await create();await send(tool,'tool goal');
  await wait(async()=>{try{return await readFile(join(data,'workspace/steering-effect'),'utf8');}catch{return false;}});
  assert.equal((await send(tool,'keep completed result; now reply')).status,202);const toolDone=await done(tool);
  assert.equal(await readFile(join(data,'workspace/steering-effect'),'utf8'),'once');assert.ok(toolDone.history.some((e:any)=>e.role==='tool'));
  // Steering closes an ephemeral private tool prompt, never asks for secrets in chat.
  const privateId=await create();await send(privateId,'private goal');
  await wait(async()=>(await api('/api/sessions/'+privateId+'/private-entry')).data.prompt);
  await send(privateId,'do not save credentials; just reply');assert.equal((await done(privateId)).error,null);
  assert.equal((await api('/api/sessions/'+privateId+'/private-entry')).data.prompt,null);
  const stopped=await create();await send(stopped,'hold stop');await api('/api/sessions/'+stopped+'/interrupt',{});assert.match((await done(stopped)).error,/interrupted/);
  assert.equal((await api('/api/memory-map/activity')).data.working,false);
  const stopChain=await create();await send(stopChain,'hold stop chain');await wait(async()=>seen.some(h=>h.some((e:any)=>e.content==='hold stop chain')));const stopCalls=calls;
  await send(stopChain,'hold queued before Stop');await api('/api/sessions/'+stopChain+'/interrupt',{});const stoppedChain=await done(stopChain);
  assert.equal(calls,stopCalls,'dedicated Stop must not start a queued continuation');assert.match(stoppedChain.error,/interrupted/);assert.equal(stoppedChain.history.filter((e:any)=>e.role==='user'&&e.content==='hold queued before Stop').length,1);
  // A completed response racing with an addition is a normal new admission.
  assert.equal((await send(id,'after completion')).status,202);await done(id);
  const race=await create();await send(race,'race original');await wait(async()=>seen.some(h=>h.some((e:any)=>e.content==='race original')));
  const addition=send(race,'race corrected');releaseRace();assert.equal((await addition).status,202);const raced=await done(race);assert.deepEqual(raced.history.filter((e:any)=>e.role==='user').map((e:any)=>e.content),['race original','race corrected']);assert.ok(raced.history.at(-1).content.includes('race corrected'));
  const prior=(await detail(id)).data.history;await web.close();web=await start();
  assert.deepEqual((await detail(id)).data.history,prior);assert.equal((await api('/api/memory-map/activity')).data.working,false);
  // Stale drafts are rejected without interrupting admitted work or clearing text.
  const d=(await api('/api/sessions/'+id+'/draft')).data;
  assert.equal((await api('/api/sessions/'+id+'/draft',{revision:d.revision,text:'retained correction',images:[]})).status,200);
  assert.equal((await api('/api/sessions/'+id+'/turn',{message:'retained correction',draftRevision:d.revision,images:[]})).status,409);
  assert.equal((await api('/api/sessions/'+id+'/draft')).data.text,'retained correction');
  // A rejected durable steering save must not abort the original generation.
  const blocked=await create();await send(blocked,'hold original on save failure');
  await wait(async()=>seen.some(h=>h.some((e:any)=>e.content==='hold original on save failure')));
  const temporary=join(data,'memory/webui',blocked+'.json.tmp');await mkdir(temporary);
  assert.equal((await send(blocked,'must not be admitted')).status,500);
  assert.equal((await detail(blocked)).data.busy,true);assert.ok(!seen.some(h=>h.some((e:any)=>e.content==='must not be admitted')));
  await rm(temporary,{recursive:true});await api('/api/sessions/'+blocked+'/interrupt',{});await done(blocked);
  // Recover both journal boundaries: before history append and after append but
  // before queue removal. Restart never activates inference or duplicates input.
  await web.close();const metadataPath=join(data,'memory/webui',id+'.json');
  const saved=JSON.parse(await readFile(metadataPath,'utf8')),index=prior.length;
  const steering=[{entry:{role:'user',content:'durable crash correction'},at:new Date().toISOString(),index}];
  await writeFile(metadataPath,JSON.stringify({...saved,busy:true,steering}));const beforeRestart=calls;
  web=await start();const recovered=(await detail(id)).data;
  assert.equal(calls,beforeRestart);assert.equal(recovered.history.filter((e:any)=>e.role==='user'&&e.content==='durable crash correction').length,1);assert.match(recovered.error,/Previous process stopped/);
  await web.close();const after=JSON.parse(await readFile(metadataPath,'utf8'));await writeFile(metadataPath,JSON.stringify({...after,busy:true,steering}));
  web=await start();assert.equal(calls,beforeRestart);assert.equal((await detail(id)).data.history.filter((e:any)=>e.role==='user'&&e.content==='durable crash correction').length,1);
 }finally{releaseRace();await web?.close();await rm(data,{recursive:true,force:true});}
});
