import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {parseConfig,loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {SKINS} from '../../app/skins.ts';
const root=resolve(import.meta.dirname,'../..');
test('server-authoritative drafts, metadata, TUI presentation and secure reload/password continuity',{timeout:20000},async()=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'augment-web-continuity-'));let server:Awaited<ReturnType<typeof startWebUI>>|undefined,calls=0;
 try{
  await initializeData(root,dataRoot);
  const original='# fixture owner comments\nagent_name="Fixture"\nwebui=true\n[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:1/v1"\nmodel="fixture-not-live"\n[skill_learning]\nforeground=false\nbackground=false\n';
  await writeFile(join(dataRoot,'config/augment.toml'),original);await writeFile(join(dataRoot,'config/webui.toml'),'bind="127.0.0.1"\n');await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nremember=true\n');
  const options={root,dataRoot,config:await loadConfig(join(dataRoot,'config/augment.toml')),port:0,providerFactory:()=>({async next(){calls++;return {kind:'reply' as const,message:'Native fixture response'};}})};
  server=await startWebUI(options);const password=(await readFile(server.passwordFile,'utf8')).trim();
  const req=async(path:string,value?:unknown,cookie='')=>{const r=await fetch(server!.url+path,{method:value===undefined?'GET':'POST',headers:{Origin:server!.url,'Content-Type':'application/json',Cookie:cookie},...(value===undefined?{}:{body:JSON.stringify(value)})});return {r,value:await r.json() as any};};
  const login=async(p:string)=>{const {r}=await req('/api/login',{password:p});assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0];};
  const one=await login(password),two=await login(password);
  assert.equal((await req('/api/presentation')).r.status,401);
  const appearance=(await req('/api/presentation',undefined,one)).value;assert.deepEqual(appearance.skins,SKINS);assert.equal(appearance.accent,'#169CAC');assert.equal(appearance.name,'Fixture');
  const saved=(await req('/api/presentation',{revision:appearance.revision,agentName:'Connected fixture',accent:'#66FFA4'},one));assert.equal(saved.r.status,200);assert.equal(saved.value.name,'Connected fixture');
  assert.equal((await req('/api/presentation',{revision:appearance.revision,agentName:'Stale tab',accent:'#169CAC'},two)).r.status,409);
  assert.equal((await req('/api/presentation',{revision:saved.value.revision,agentName:'Bad',accent:'red'},two)).r.status,400);
  const config=await readFile(join(dataRoot,'config/augment.toml'),'utf8');assert.ok(config.includes('# fixture owner comments'));assert.ok(config.includes('model="fixture-not-live"'));assert.ok(config.includes('base_url="http://127.0.0.1:1/v1"'));
  assert.equal((await req('/api/self',undefined,one)).value.name,'Connected fixture');
  assert.equal((await req('/api/effects',undefined,one)).value.duration,800);
  const a=(await req('/api/sessions',{title:'Native conversation'},one)).value,b=(await req('/api/sessions',{title:'Other conversation'},one)).value;
  const path='/api/sessions/'+a.id;
  assert.equal((await req(path+'/draft',undefined,one)).value.text,'');
  assert.equal((await req(path+'/draft',{revision:0,text:'durable unsent text'},one)).r.status,200);
  assert.equal((await req(path+'/draft',{revision:0,text:'stale'},two)).r.status,409);
  assert.equal((await req('/api/sessions/'+b.id+'/draft',undefined,one)).value.text,'');assert.equal(calls,0);
  assert.equal((await req(path+'/metadata',{revision:0,archived:true,title:'Renamed fixture'},one)).r.status,200);
  assert.equal((await req(path+'/metadata',{revision:0,title:'Stale'},two)).r.status,409);
  assert.equal((await req('/api/sessions?search=renamed&archived=true',undefined,two)).value.sessions.length,1);
  await server.close();server=await startWebUI(options);
  assert.equal((await req('/api/admin',undefined,one)).r.status,200);assert.equal((await req(path+'/draft',undefined,two)).value.text,'durable unsent text');assert.equal(calls,0);
  assert.equal((await req(path+'/turn',{message:'first native turn',draftRevision:0},one)).r.status,409);
  assert.equal((await req(path+'/turn',{message:'first native turn',draftRevision:1},one)).r.status,202);
  let done:any;for(let i=0;i<100;i++){done=(await req(path,undefined,one)).value;if(!done.busy)break;await new Promise(r=>setTimeout(r,20));}assert.equal(done.error,null);assert.equal(done.history.at(-1).content,'Native fixture response');assert.equal(calls,1);
  assert.equal((await req(path+'/draft',undefined,one)).value.text,'');
  assert.equal((await req('/api/sessions?search=first%20native&archived=true',undefined,one)).value.sessions.length,1);
  assert.equal((await req('/api/password',{current:'wrong',next:'synthetic-changed-password'},one)).r.status,400);
  assert.equal((await req('/api/password',{current:password,next:'synthetic-changed-password'},one)).r.status,200);
  assert.equal((await req('/api/admin',undefined,one)).r.status,200);assert.equal((await req('/api/admin',undefined,two)).r.status,401);
  assert.equal((await req('/api/login',{password})).r.status,401);const third=await login('synthetic-changed-password');assert.ok(third);
  await server.close();server=await startWebUI(options);assert.equal((await req('/api/admin',undefined,one)).r.status,200);assert.equal((await req('/api/admin',undefined,two)).r.status,401);assert.equal(calls,1);
  assert.equal((await stat(join(dataRoot,'config/webui-auth/sessions.db'))).mode&0o777,0o600);
  const disk=await readFile(join(dataRoot,'config/webui-auth/sessions.db'));assert.ok(!disk.includes(Buffer.from(one.split('=')[1])));assert.ok(!disk.includes(Buffer.from('synthetic-changed-password')));
 }finally{await server?.close();await rm(dataRoot,{recursive:true,force:true});}
});


test('password credential transaction restores prior credential and sessions after handled session-store failure',async()=>{
 const {ownerAuth}=await import('../../app/webui/auth.ts');const {DatabaseSync}=await import('node:sqlite');
 const dir=await mkdtemp(join(tmpdir(),'augment-auth-rollback-'));let auth:Awaited<ReturnType<typeof ownerAuth>>|undefined;
 const prepare=DatabaseSync.prototype.prepare;
 try{
  auth=await ownerAuth(dir,120);const password=(await readFile(auth.passwordFile,'utf8')).trim(),cookie=await auth.login(password);assert.ok(cookie);
  const request={headers:{cookie:cookie!.split(';')[0]},socket:{remoteAddress:'127.0.0.1'}} as any;
  const before=await readFile(join(dir,'webui-auth/credential.json'),'utf8');let failed=false;
  DatabaseSync.prototype.prepare=function(sql:string){if(!failed&&sql.startsWith('UPDATE sessions SET credential')){failed=true;throw Error('synthetic session store failure');}return prepare.call(this,sql);};
  await assert.rejects(auth.changePassword(request,password,'synthetic-new-password'),/session store failure/);assert.ok(failed);
  assert.equal(await readFile(join(dir,'webui-auth/credential.json'),'utf8'),before);assert.ok(auth.authenticated(request));assert.ok(await auth.login(password));assert.equal(await auth.login('synthetic-new-password'),undefined);
 }finally{DatabaseSync.prototype.prepare=prepare;auth?.close();await rm(dir,{recursive:true,force:true});}
});


test('native WebUI drain closes admission and saves accepted work without interrupt or replay',async()=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'augment-web-drain-'));let server:Awaited<ReturnType<typeof startWebUI>>|undefined,release!:()=>void,calls=0;
 const barrier=new Promise<void>(r=>release=r);
 try{
  await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/augment.toml'),'webui=true\n[skill_learning]\nforeground=false\nbackground=false\n');await writeFile(join(dataRoot,'config/webui.toml'),'bind="127.0.0.1"\n');await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nremember=true\n');
  const options={root,dataRoot,config:await loadConfig(join(dataRoot,'config/augment.toml')),port:0,providerFactory:()=>({async next(){calls++;await barrier;return {kind:'reply' as const,message:'Accepted native work completed'};}})};
  server=await startWebUI(options);const password=(await readFile(server.passwordFile,'utf8')).trim();const login=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});const cookie=login.headers.get('set-cookie')!.split(';')[0];
  const request=(path:string,value?:unknown)=>fetch(server!.url+path,{method:value===undefined?'GET':'POST',headers:{Origin:server!.url,'Content-Type':'application/json',Cookie:cookie},...(value===undefined?{}:{body:JSON.stringify(value)})});
  const m=await (await request('/api/sessions',{title:'Drain native work'})).json() as any;
  assert.equal((await request('/api/sessions/'+m.id+'/turn',{message:'accepted work'})).status,202);
  let drained=false;const draining=server.drain().then(()=>{drained=true;});
  assert.equal((await request('/api/sessions',{title:'Must not create'})).status,503);assert.equal((await request('/api/sessions/'+m.id+'/turn',{message:'Must not replay'})).status,503);assert.equal(drained,false);
  release();await draining;server=await startWebUI(options);const after=await (await request('/api/sessions/'+m.id)).json() as any;assert.equal(after.error,null);assert.equal(after.history.at(-1).content,'Accepted native work completed');assert.equal(calls,1);
 }finally{release();await server?.close();await rm(dataRoot,{recursive:true,force:true});}
});
