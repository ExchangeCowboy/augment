import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {ownerAuth} from '../../app/webui/auth.ts';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {stringify} from '../../app/dependencies/toml.ts';
import {initializeData} from '../../app/paths.ts';
import {parseConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
const product=resolve(import.meta.dirname,'../..');

async function readPin(file:string){
 const child=spawn('/usr/bin/python3',['-c',"import sqlite3,sys;from pathlib import Path;c=sqlite3.connect(Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True);c.execute('BEGIN');c.execute('SELECT name FROM sqlite_schema').fetchall();print('pinned',flush=True);sys.stdin.read();c.close()",file],{stdio:['pipe','pipe','pipe']});
 let failure='';child.stderr.on('data',data=>{failure+=data;});
 const closed=once(child,'close');
 await Promise.race([once(child.stdout,'data').then(([data])=>assert.equal(String(data).trim(),'pinned')),closed.then(()=>{throw Error('Read pin exited before readiness: '+failure);})]);
 return async()=>{child.stdin.end();await closed;assert.equal(child.exitCode,0,failure);};
}
async function nativeFixture(){
 const root=await mkdtemp(join(tmpdir(),'webui-auth-lock-'));
 await initializeData(product,root);
 const config=parseConfig({webui:true,onboarding:{first_run:false},skill_learning:{foreground:false,background:false}});
 await writeFile(join(root,'config/augment.toml'),stringify(config as any));
 await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nsession_lifetime_seconds=120\n');
 const {ModRegistry}=await import('../../app/mods.ts');
 const mods=new ModRegistry(join(product,'mods'),join(root,'config'));await mods.setChoices(Object.fromEntries(mods.statuses().map(m=>[m.id,false])));
 const server=await startWebUI({root:product,dataRoot:root,config,port:0,providerFactory:()=>({next:async()=>{throw Error('No provider request expected');}})});
 const password=(await readFile(server.passwordFile,'utf8')).trim();
 const login=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});assert.equal(login.status,200);
 const cookie=login.headers.get('set-cookie')!.split(';')[0];
 const created=await fetch(server.url+'/api/sessions',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({title:'Pinned-reader fixture'})});assert.equal(created.status,201);const session=await created.json() as any;
 return {root,server,cookie,path:'/api/sessions/'+session.id,async close(){await server.close();await rm(root,{recursive:true,force:true});}};
}

test('native session GET remains authenticated under a held rollback auth reader beyond busy timeout',async()=>{
 const f=await nativeFixture();let release:(()=>Promise<void>)|undefined;
 try{
  const db=new DatabaseSync(join(f.root,'config/webui-auth/sessions.db'));assert.equal((db.prepare('PRAGMA journal_mode').get() as any).journal_mode,'delete');db.close();
  release=await readPin(join(f.root,'config/webui-auth/sessions.db'));
  // Deliberately qualify a pin longer than the existing 3000ms busy timeout,
  // not a retry or delay that hides an error. Keep it held through the GET.
  await delay(3100);const started=performance.now();
  const response=await fetch(f.server.url+f.path,{headers:{Cookie:f.cookie}});const body=await response.json() as any;
  console.log(JSON.stringify({case:'auth-reader',method:'GET',route:f.path,status:response.status,elapsedMs:Math.round(performance.now()-started),...(response.status===500?{body}:{authenticated:true})}));
  assert.equal(response.status,200,'Valid authentication GET must not write/prune while a backup reader is pinned');assert.equal(body.id,f.path.split('/').at(-1));
 }finally{await release?.();await f.close();}
});

test('native empty-session GET is read-only under held auth and activity readers',async()=>{
 const f=await nativeFixture();const releases:(()=>Promise<void>)[]=[];
 try{
  releases.push(await readPin(join(f.root,'config/webui-auth/sessions.db')));
  releases.push(await readPin(join(f.root,'memory/webui/activity.db')));
  await delay(3100);const started=performance.now();
  const response=await fetch(f.server.url+f.path,{headers:{Cookie:f.cookie}});const body=await response.json() as any;
  console.log(JSON.stringify({case:'auth-and-activity-readers',method:'GET',route:f.path,status:response.status,elapsedMs:Math.round(performance.now()-started),...(response.status===500?{body}:{authenticated:true})}));
  assert.equal(response.status,200,'Session details must not save empty activity during a read');assert.equal(body.id,f.path.split('/').at(-1));
 }finally{for(const release of releases.reverse())await release();await f.close();}
});

test('read-only authentication retains expiry, credential, revocation, logout, reset and bounded cleanup safeguards',async()=>{
 const root=await mkdtemp(join(tmpdir(),'auth-validity-lock-'));let auth:Awaited<ReturnType<typeof ownerAuth>>|undefined,release:(()=>Promise<void>)|undefined,db:DatabaseSync|undefined;
 const request=(cookie:string)=>({headers:{cookie:cookie.split(';')[0]},socket:{remoteAddress:'127.0.0.1'}} as any);
 const hash=(cookie:string)=>createHash('sha256').update(cookie.split(';')[0].slice('augment_owner='.length)).digest('hex');
 try{
  auth=await ownerAuth(root,120);const password=(await readFile(auth.passwordFile,'utf8')).trim();
  const valid=(await auth.login(password))!,expired=auth.issueSession(),stale=auth.issueSession(),revoked=auth.issueSession();
  auth.logout(request(revoked));db=new DatabaseSync(join(root,'webui-auth/sessions.db'));
  db.prepare('UPDATE sessions SET expires=0 WHERE hash=?').run(hash(expired));db.prepare('UPDATE sessions SET credential=? WHERE hash=?').run('synthetic-stale-fingerprint',hash(stale));
  const before=await readFile(join(root,'webui-auth/sessions.db'));release=await readPin(join(root,'webui-auth/sessions.db'));
  assert.equal(auth.authenticated(request(valid)),true);
  for(const cookie of [expired,stale,revoked,'augment_owner=invalid'])assert.equal(auth.authenticated(request(cookie)),false);
  assert.deepEqual(await readFile(join(root,'webui-auth/sessions.db')),before,'authentication reads changed durable session state');
  await release();release=undefined;
  // Existing issuance housekeeping removes expired/obsolete rows and caps storage.
  auth.issueSession();assert.equal(db.prepare('SELECT hash FROM sessions WHERE hash IN (?,?)').all(hash(expired),hash(stale)).length,0);
  for(let i=0;i<40;i++)auth.issueSession();assert.equal((db.prepare('SELECT count(*) AS n FROM sessions').get() as any).n,32);
  const current=auth.issueSession(),other=auth.issueSession();await auth.changePassword(request(current),password,'synthetic-lock-fix-password');
  assert.equal(auth.authenticated(request(current)),true);assert.equal(auth.authenticated(request(other)),false);assert.equal(await auth.login(password),undefined);
  const changed=(await auth.login('synthetic-lock-fix-password'))!;assert.ok(changed);assert.match(auth.logout(request(changed)),/Max-Age=0/);assert.equal(auth.authenticated(request(changed)),false);
  // Owner-authorized reset still requires a valid session and invalidates peers.
  const resetPeer=auth.issueSession();await auth.changePassword(request(current),'','synthetic-lock-fix-reset',true);assert.equal(auth.authenticated(request(current)),true);assert.equal(auth.authenticated(request(resetPeer)),false);
  auth.revokeSessions();assert.equal(auth.authenticated(request(current)),false);assert.equal((db.prepare('SELECT count(*) AS n FROM sessions').get() as any).n,0);
  auth.close();assert.equal(auth.authenticated(request(current)),false);auth=undefined;
 }finally{await release?.();db?.close();auth?.close();await rm(root,{recursive:true,force:true});}
});
