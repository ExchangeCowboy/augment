import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {initializeData} from '../../app/paths.ts';
import {parseConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';

test('authenticated revisioned widget preferences survive restart and reject stale and malformed writes',async()=>{
 const root=resolve(import.meta.dirname,'../..'),dataRoot=await mkdtemp(join(tmpdir(),'widget-settings-'));let server:any;
 try{await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/webui.toml'),'bind = "127.0.0.1"\n');const options={root,dataRoot,port:0,config:parseConfig({webui:true,tools:{a2a:false,clock:false,cortex:false,}})};
 const start=async()=>{server=await startWebUI(options);const password=(await readFile(server.passwordFile,'utf8')).trim();const r=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});return r.headers.get('set-cookie')!.split(';')[0];};let cookie=await start();
 const api=async(value?:unknown)=>{const r=await fetch(server.url+'/api/widgets',{method:value===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:server.url,'Content-Type':'application/json'},...(value===undefined?{}:{body:JSON.stringify(value)})});return {status:r.status,value:await r.json()};};
 const initial=await api();assert.equal(initial.status,200,'settings read must exist');assert.equal(initial.value.revision,0);assert.equal(initial.value.layout.first,'conversations');assert.ok(!JSON.stringify(initial.value.layout).includes('backchatter'));assert.ok(!JSON.stringify(initial.value.layout).includes('agents'));
 const update={...initial.value,appearances:{Augment:{color:'#f97316',abbreviation:'A2'}}};const results=await Promise.all([api(update),api(update)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);const saved=(await api()).value;assert.equal(saved.revision,1);assert.equal(saved.appearances.Augment.abbreviation,'A2');
 for(const invalid of [{...saved,revision:-1},{...saved,layout:'activity'},{...saved,layout:{axis:'y',ratio:0.5,first:'chat',second:'chat'}},{...saved,appearances:{Augment:{color:'red',abbreviation:'ABC'}}},{...saved,unknown:true}])assert.equal((await api(invalid)).status,400);
 assert.deepEqual((await api()).value,saved);await server.close();cookie=await start();assert.deepEqual((await api()).value,saved);
 const communication=await fetch(server.url+'/api/backchatter',{headers:{Cookie:cookie}});assert.equal(communication.status,400,'disabled A2A communication route fails closed');assert.ok((await communication.json()).error);
 await writeFile(join(dataRoot,'config/a2a.toml'),'agent_id = "Augment"\n[peers.Peer]\nagent_id = "Peer"\n');const identity=await (await fetch(server.url+'/api/self',{headers:{Cookie:cookie}})).json();assert.deepEqual(identity.agents.map((a:any)=>a.id),['Augment'],'disabled A2A does not advertise inactive peers');
 const denied=await fetch(server.url+'/api/widgets');assert.equal(denied.status,401);
 }finally{await server?.close();await rm(dataRoot,{recursive:true,force:true});}
});
