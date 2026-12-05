import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import type {ProviderInput} from '../../app/types.ts';
const product=resolve(import.meta.dirname,'../..');
test('native WebUI HTTP blocks, loads, executes and requires reload on next/restored session turn (offline plumbing)',async()=>{
 const root=await mkdtemp(join(tmpdir(),'usage-webui-'));let web:Awaited<ReturnType<typeof startWebUI>>|undefined;
 let phase=0,decision=0;const blocked:number[]=[];
 try{
  await initializeData(product,root);
  await writeFile(join(root,'config/augment.toml'),'webui=true\n[onboarding]\nfirst_run=false\n[skill_learning]\nforeground=false\nbackground=false\n');
  await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nedit-file=true\n');
  const provider={next:async(input:ProviderInput)=>{
   const file=join(root,'workspace',`phase-${phase}.txt`);
   const patch=`*** Begin Patch\n*** Add File: phase-${phase}.txt\n+verified phase ${phase}\n*** End Patch`;
   const step=decision++;
   if(step===0){assert.ok(input.tools.find(t=>t.name==='edit-file')?.description.includes('load-skill({"name":"apply-patch-use"})'));return {kind:'tool' as const,tool:'edit-file',arguments:{patch}};}
   if(step===1){assert.equal(existsSync(file),false);const result=JSON.parse(input.history.at(-1)!.content);assert.equal(result.ok,false);assert.match(result.error,/load-skill.*apply-patch-use/);blocked.push(phase);return {kind:'tool' as const,tool:'load-skill',arguments:{name:'apply-patch-use'}};}
   if(step===2){const result=JSON.parse(input.history.at(-1)!.content);assert.equal(result.ok,true);assert.equal(result.data.name,'apply-patch-use');return {kind:'tool' as const,tool:'edit-file',arguments:{patch}};}
   assert.equal(await readFile(file,'utf8'),`verified phase ${phase}\n`);return {kind:'reply' as const,message:`Phase ${phase} completed after required load`};
  }};
  const start=async()=>startWebUI({root:product,dataRoot:root,config:await loadConfig(join(root,'config/augment.toml')),port:0,providerFactory:()=>provider});
  web=await start();
  const call=async(path:string,body?:unknown)=>{const response=await fetch(web!.url+path,{method:body===undefined?'GET':'POST',headers:{Origin:web!.url,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,data:await response.json() as any};};
  const created=await call('/api/sessions',{title:'Offline usage gates'});assert.equal(created.status,201);const path='/api/sessions/'+created.data.id;
  const run=async()=>{decision=0;assert.equal((await call(path+'/turn',{message:`Write phase ${phase}`})).status,202);for(let n=0;n<250;n++){const current=await call(path);if(!current.data.busy){assert.equal(current.data.error,null);assert.equal(await readFile(join(root,'workspace',`phase-${phase}.txt`),'utf8'),`verified phase ${phase}\n`);return current.data;}await new Promise(r=>setTimeout(r,20));}throw Error('Bounded HTTP turn timeout');};
  await run();phase=1;await run();await web.drain();await web.close();web=undefined;
  web=await start();const restored=await call(path);assert.equal(restored.status,200);assert.match(JSON.stringify(restored.data),/Phase 0 completed/);
  phase=2;await run();assert.deepEqual(blocked,[0,1,2]);
 }finally{await web?.close();await rm(root,{recursive:true,force:true});}
});
