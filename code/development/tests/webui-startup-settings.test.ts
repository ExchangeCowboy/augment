import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
const root=resolve(import.meta.dirname,'../..');
for(const legacyTimezone of [false,true])for(const firstRun of [false,true])test(`stock configured launches admit work without Admin (${legacyTimezone?'legacy timezone migration':'fresh saved settings'}, onboarding=${firstRun})`,async()=>{
 const data=await mkdtemp(join(tmpdir(),'webui-startup-settings-'));let web:Awaited<ReturnType<typeof startWebUI>>|undefined;
 try{
  await initializeData(root,data);
  await writeFile(join(data,'config/augment.toml'),'webui=true\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:11434/v1"\nmodel="offline-fixture"\n[onboarding]\nfirst_run='+firstRun+'\n[skill_learning]\nforeground=false\nbackground=false\n');
  await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  // A valid pre-migration owner timezone is moved by the native Clock launch hook.
  if(legacyTimezone)await writeFile(join(data,'identity/user.md'),'# Synthetic user\n<!-- augment:user-timezone:start -->\nZIP: 30301\nTimezone: America/New_York\nConfirmed by user: yes\n<!-- augment:user-timezone:end -->\n');
  for(let launch=0;launch<3;launch++){
   const before=new Map(await Promise.all((await readdir(join(data,'config'))).filter(f=>f.endsWith('.toml')).map(async f=>[f,await readFile(join(data,'config',f),'utf8')] as const)));
   web=await startWebUI({root,dataRoot:data,config:await loadConfig(join(data,'config/augment.toml')),port:0,providerFactory:()=>({async next(){return {kind:'reply',message:'Offline fixture response'};}})});
   const runtime=await (await fetch(web.url+'/api/runtime')).json();
   const changed=[];for(const [file,old] of before)if(old!==await readFile(join(data,'config',file),'utf8'))changed.push(file);
   console.log(JSON.stringify({legacyTimezone,firstRun,launch,runtime,changed}));
   const call=async(path:string,body:unknown)=>fetch(web!.url+path,{method:'POST',headers:{Origin:web!.url,'Content-Type':'application/json'},body:JSON.stringify(body)});
   const session=await (await call('/api/sessions',{title:'Cold startup'})).json();const response=await call('/api/sessions/'+session.id+'/turn',{message:'Offline first turn'});assert.equal(response.status,202,await response.text());assert.equal(runtime.state,'ready','valid saved settings are effective on launch');
   if(launch===2){
    const file=join(data,'config/augment.toml'),valid=await readFile(file,'utf8');
    await writeFile(file,valid.replace('model="offline-fixture"','model="genuinely-unapplied"'));
    assert.equal((await (await fetch(web.url+'/api/runtime')).json()).state,'pending');assert.equal((await call('/api/sessions/'+session.id+'/turn',{message:'Must not dispatch stale provider'})).status,503);
    await writeFile(file,valid+'\n[user_timezone]\nzip="30301"\ntimezone="America/New_York"\nconfirmed=false\n');
    const invalid=await (await fetch(web.url+'/api/runtime')).json();assert.equal(invalid.state,'pending');assert.match(invalid.error,/invalid/);assert.equal((await call('/api/sessions/'+session.id+'/turn',{message:'Must not dispatch invalid live settings'})).status,503);
    await writeFile(file,valid);
   }
   await web.drain();web=undefined;
  }
 }finally{await web?.close();await rm(data,{recursive:true,force:true});}
});
