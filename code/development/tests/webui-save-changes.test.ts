import {configuration} from '../../app/webui/configuration.ts';
import {createServer} from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
test('saved-but-unapplied failure stays guarded and a repaired native config can be retried',async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-save-retry-'));let web:any;
 try{
  await initializeData(root,data);await writeFile(join(data,'config/augment.toml'),'webui=true\n[skill_learning]\nforeground=false\nbackground=false\n');await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  web=await startWebUI({root,dataRoot:data,config:await loadConfig(join(data,'config/augment.toml')),port:0,providerFactory:()=>({async next(){return {kind:'reply',message:'offline'};}})});
  const call=async(path:string,body?:unknown)=>{const r=await fetch(web.url+path,body===undefined?{}:{method:'POST',headers:{Origin:web.url,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,value:await r.json() as any};};
  const wait=async()=>{for(let i=0;i<150;i++){const r=(await call('/api/runtime')).value;if(r.state!=='reloading')return r;await new Promise(r=>setTimeout(r,20));}throw Error('Apply did not settle');};
  const tool=join(data,'config/clock.toml'),valid=await readFile(tool,'utf8');await writeFile(tool,'enabled=7\n');
  let s=(await call('/api/settings')).value;let response=await call('/api/settings',{revisions:s.revisions,values:{...s.values,agentName:'Saved despite apply failure'}});assert.equal(response.value.saved,true);const failed=await wait();assert.equal(failed.state,'failed');assert.equal(failed.pendingApply,true);
  assert.equal((await call('/api/settings')).value.values.agentName,'Saved despite apply failure');
  const session=(await call('/api/sessions',{title:'Guarded failure'})).value;assert.equal((await call('/api/sessions/'+session.id+'/turn',{message:'Must remain guarded'})).status,503);
  await writeFile(tool,valid);s=(await call('/api/settings')).value;response=await call('/api/settings',{revisions:s.revisions,values:s.values});assert.equal(response.value.saved,true);assert.equal((await wait()).state,'ready','retry must observe repaired tool inputs instead of a stale failed snapshot');
 }finally{await web?.close();await rm(data,{recursive:true,force:true});}
});
test('real provider setup stages a draft until the single native settings transaction saves it',async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-provider-draft-'));let web:any;
 const models=createServer((_req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[{id:'offline-old'},{id:'offline-new'}]}));});
 await new Promise<void>(r=>models.listen(0,'127.0.0.1',r));const address=models.address() as {port:number};
 try{
  await initializeData(root,data);await writeFile(join(data,'config/augment.toml'),`webui=true\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:${address.port}/v1"\nmodel="offline-old"\n[skill_learning]\nforeground=false\nbackground=false\n`);await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  const before=await readFile(join(data,'config/augment.toml'),'utf8');
  web=await startWebUI({root,dataRoot:data,config:await loadConfig(join(data,'config/augment.toml')),port:0,providerFactory:()=>({async next(){return {kind:'reply',message:'offline'};}})});
  const call=async(path:string,body?:unknown)=>{const r=await fetch(web.url+path,body===undefined?{}:{method:'POST',headers:{Origin:web.url,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,value:await r.json() as any};};
  let c=(await call('/api/configuration')).value;assert.equal((await call('/api/configuration',{revision:c.revision})).status,202);
  const until=async(check:(c:any)=>boolean)=>{for(let i=0;i<100;i++){const c=(await call('/api/configuration')).value;if(check(c))return c;await new Promise(r=>setTimeout(r,10));}throw Error('Provider draft did not settle');};
  for(const answer of ['openai-compatible','existing','1']){c=await until(c=>!!c.flow?.prompt);const response=await call('/api/configuration/answer',{id:c.flow.id,revision:c.flow.revision,answer});assert.equal(response.status,200);}
  c=await until(c=>!c.settling);assert.equal(c.flow.state,'completed');assert(c.draftId);assert.equal(c.model,'offline-new');assert.equal(await readFile(join(data,'config/augment.toml'),'utf8'),before,'provider setup must not independently save');assert.equal((await call('/api/runtime')).value.effectiveModel,'offline-old');
  const s=(await call('/api/settings')).value;assert.equal(s.revisions.providerDraft,c.draftId);const saved=await call('/api/settings',{revisions:s.revisions,values:{...s.values,agentName:'Provider and ordinary draft together'}});assert.equal(saved.status,202);assert.equal(saved.value.settings.revisions.providerDraft,null);
  for(let i=0;i<100;i++){const r=(await call('/api/runtime')).value;if(r.state==='ready'){assert.equal(r.effectiveModel,'offline-new');break;}assert.notEqual(r.state,'failed',r.error);await new Promise(r=>setTimeout(r,10));}
  assert.equal((await call('/api/settings')).value.values.agentName,'Provider and ordinary draft together');assert.equal((await call('/api/configuration')).value.draftId,null);assert.match((await call('/api/configuration')).value.flow.notice,/configuration saved/);
  const beforeService=await readFile(join(data,'config/augment.toml'),'utf8');c=(await call('/api/configuration')).value;await call('/api/configuration',{revision:c.revision});
  for(const answer of ['openai-compatible','setup',`http://127.0.0.1:${address.port}/v1`,'','0','y']){c=await until(c=>!!c.flow?.prompt);assert.equal((await call('/api/configuration/answer',{id:c.flow.id,revision:c.flow.revision,answer})).status,200);}
  c=await until(c=>!c.settling);assert.equal(c.flow.state,'completed');assert.equal(c.serviceRequested,true);
  const serviceDraft=(await call('/api/settings')).value;assert.equal(serviceDraft.values.service,true);
  const blocked=await call('/api/settings',{revisions:serviceDraft.revisions,values:{...serviceDraft.values,agentName:'Blocked service draft'}});assert.equal(blocked.status,409);assert.match(blocked.value.error,/no safe service handoff/);assert.equal(await readFile(join(data,'config/augment.toml'),'utf8'),beforeService);assert.equal((await call('/api/configuration')).value.draftId,c.draftId,'blocked service preserves provider draft');
  assert.equal((await call('/api/settings',{revisions:serviceDraft.revisions,values:{...serviceDraft.values,service:false,agentName:'Explicitly deselected service'}})).status,202);
  assert.equal((await call('/api/settings')).value.values.agentName,'Explicitly deselected service');
 }finally{await web?.close();await new Promise<void>(r=>models.close(()=>r()));await rm(data,{recursive:true,force:true});}
});
test('unified save preserves sign-in and native drain while applying mod/access choices together',async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-save-drain-'));let web:any,release!:()=>void;const hold=new Promise<void>(r=>release=r);let calls=0;
 try{
  await initializeData(root,data);await writeFile(join(data,'config/augment.toml'),'webui=true\n[skill_learning]\nforeground=false\nbackground=false\n');await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  web=await startWebUI({root,dataRoot:data,config:await loadConfig(join(data,'config/augment.toml')),port:0,providerFactory:()=>({async next(){calls++;await hold;return {kind:'reply',message:'admitted native work finished'};}})});
  let cookie='';const call=async(path:string,body?:unknown)=>{const r=await fetch(web.url+path,body===undefined?{headers:{Cookie:cookie}}:{method:'POST',headers:{Origin:web.url,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie')!.split(';')[0];return {status:r.status,value:await r.json() as any};};
  const session=(await call('/api/sessions',{title:'Native drain'})).value;assert.equal((await call('/api/sessions/'+session.id+'/turn',{message:'admitted offline work'})).status,202);
  for(let i=0;i<100&&!calls;i++)await new Promise(r=>setTimeout(r,10));assert.equal(calls,1);
  const s=(await call('/api/settings')).value,values={...s.values,agentName:'All drafts together',passwordRequired:true,access:{...s.values.access,level:2},mods:{...s.values.mods,clock:false}};
  const saved=await call('/api/settings',{revisions:s.revisions,values});assert.equal(saved.status,202);assert.equal(saved.value.saved,true);assert(cookie,'enabling browser receives a signed-in session');assert.equal((await fetch(web.url+'/api/runtime')).status,401,'other unsigned browser is denied');assert.equal((await call('/api/runtime')).value.state,'reloading');assert.equal((await call('/api/sessions/'+session.id+'/turn',{message:'not admitted during drain'})).status,503);
  release();for(let i=0;i<150;i++){const r=(await call('/api/runtime')).value;if(r.state==='ready')break;assert.notEqual(r.state,'failed',r.error);await new Promise(r=>setTimeout(r,10));}assert.equal((await call('/api/runtime')).value.state,'ready');assert.equal(calls,1,'drain never replays accepted work');
  assert.equal((await call('/api/sessions/'+session.id)).value.history.at(-1).content,'admitted native work finished');const current=(await call('/api/settings')).value;assert.equal(current.values.agentName,'All drafts together');assert.equal(current.values.access.level,2);assert.equal(current.values.passwordRequired,true);assert.equal(current.mods.find((m:any)=>m.id==='clock').running,false);assert.match(await readFile(join(data,'identity/augment.md'),'utf8'),/Selected: 2\./);
  assert.equal((await fetch(web.url+'/api/settings',{method:'POST',headers:{Origin:'http://example.invalid','Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({revisions:current.revisions,values:current.values})})).status,403);
 }finally{release();await web?.close();await rm(data,{recursive:true,force:true});}
});
test('save completion cannot discard a different provider draft',async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-draft-cas-'));let flow:ReturnType<typeof configuration>|undefined;
 try{await initializeData(root,data);const path=join(data,'config/augment.toml'),before=await readFile(path,'utf8');flow=configuration(root,data,{draft:true,runner:async(_root,_data,_io,options)=>{await options!.commit!([{path,before,content:'webui=true\n[provider]\ntype="codex"\nmodel="synthetic-draft"\n'}],join(data,'app/temp'));}});flow.start((await flow.get()).revision);for(let i=0;i<100&&flow.busy();i++)await new Promise(r=>setTimeout(r,10));const id=(await flow.get()).draftId;assert(id);flow.clearDraft('not-the-saved-draft');assert.equal((await flow.get()).draftId,id,'newer draft must survive an earlier save completion');flow.clearDraft(id);assert.equal((await flow.get()).draftId,null);assert.equal(await readFile(path,'utf8'),before);
 }finally{await flow?.close();await rm(data,{recursive:true,force:true});}
});
const root=resolve(import.meta.dirname,'../..');
test('one settings transaction validates all drafts, saves together and applies actual runtime',async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-save-changes-'));let web:any;
 try{
  await initializeData(root,data);await writeFile(join(data,'config/augment.toml'),'webui=true\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:11434/v1"\nmodel="offline"\n[skill_learning]\nforeground=false\nbackground=false\n');await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  web=await startWebUI({root,dataRoot:data,config:await loadConfig(join(data,'config/augment.toml')),port:0,providerFactory:()=>({async next(){return {kind:'reply',message:'offline'};}})});
  const call=async(body?:unknown)=>{const r=await fetch(web.url+'/api/settings',body===undefined?{}:{method:'POST',headers:{Origin:web.url,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:r.status,value:await r.json() as any};};
  const initial=await call();assert.equal(initial.status,200);const baseline=await readFile(join(data,'config/augment.toml'),'utf8');const s=initial.value;
  const drafts={...s.values,agentName:'Unified draft',vision:true,effects:{...s.values.effects,duration:1}};
  assert.equal((await call({revisions:s.revisions,values:drafts})).status,400);assert.equal(await readFile(join(data,'config/augment.toml'),'utf8'),baseline,'invalid sibling cannot partially save name or capability');
  drafts.effects.duration=600;const saved=await call({revisions:s.revisions,values:drafts});assert.equal(saved.status,202);assert.equal(saved.value.saved,true);
  for(let i=0;i<150;i++){const r=await (await fetch(web.url+'/api/runtime')).json();if(r.state==='ready')break;assert.notEqual(r.state,'failed',r.error);await new Promise(r=>setTimeout(r,20));}
  const current=await call();assert.equal(current.value.values.agentName,'Unified draft');assert.equal(current.value.values.vision,true);assert.equal(current.value.values.effects.duration,600);assert.equal((await (await fetch(web.url+'/api/runtime')).json()).state,'ready');
  assert.equal((await call({revisions:s.revisions,values:drafts})).status,409,'stale complete snapshot must not overwrite any file');
 }finally{await web?.close();await rm(data,{recursive:true,force:true});}
});
