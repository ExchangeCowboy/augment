import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,lstatSync,chmodSync,symlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??fileURLToPath(new URL('../../',import.meta.url)));
const load=async(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Vault,copiedID,seal,unseal,digest}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
const {ModRegistry}=await load('app/mods.ts');
const {AccessPolicy}=await load('app/access.ts');
const {parseA2AConfig}=await load('mods/a2a/tools/a2a/config.ts');
const {remote}=await load('mods/password-vault/transport.ts');
const {httpUse}=await load('mods/password-vault/http.ts');
const {stringify}=await load('app/dependencies/toml.ts');
// Optional chained acceptance: consume a synthetic password actually entered through
// the real CLI private form, without ever exporting its value to the harness/model.
let privateCredential:any;
if(process.env.AUGMENT_VAULT_PRIVATE_FIXTURE){const entered=new Vault(process.env.AUGMENT_VAULT_PRIVATE_FIXTURE);try{const rows=entered.list();assert.equal(rows.length,1);privateCredential=entered.use(rows[0].id,(c:any)=>c);}finally{entered.close();}}
const secret=privateCredential?.password??'fixture-'+crypto.randomUUID(),newSecret='rotated-'+crypto.randomUUID();
const roots:string[]=[];
const peerResults:any[]=[];
function fixture(id='Teacher',peer='Student',managers:string[]=[],enabled=true){
 const root=mkdtempSync(join(process.env.TMPDIR!,'augment-password-vault-'));roots.push(root);
 for(const d of ['config','skills','workspace','memory','identity'])mkdirSync(join(root,d),{recursive:true});
 writeFileSync(join(root,'config/mods.toml'),stringify({mods:{a2a:enabled,'password-vault':enabled,'load-skill':true}}));
 writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel = 3\n');
 writeFileSync(join(root,'config/password-vault.toml'),stringify({enabled:true,managers}));
 const config={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:id,bind_host:'127.0.0.1',bind_port:9900,incoming_policy:'isolated_while_interactive',max_workers:1,peers:{[peer]:{agent_id:peer,url:'http://127.0.0.1:9999/',protocol_version:'1.0',credential_env:id==='Teacher'?'AUGMENT_A2A_T_S':'AUGMENT_A2A_S_T',inbound_credential_env:id==='Teacher'?'AUGMENT_A2A_S_T':'AUGMENT_A2A_T_S',channels:['vault-test-channel']}},channels:{'vault-test-channel':{members:[id,peer]}}};
 writeFileSync(join(root,'config/a2a.toml'),stringify(config));return {root,config};
}
const cred=(password=secret)=>({title:'Synthetic local login',target:'https://example.invalid/login',username:'synthetic-user',password});
function scan(root:string,needles:string[]){for(const p of readdirSync(root,{recursive:true}) as string[]){const f=join(root,p);if(lstatSync(f).isFile()){const b=readFileSync(f);for(const n of needles)assert.equal(b.includes(Buffer.from(n)),false,'plaintext secret in '+p);}}}

test('stock mod stays off, no vault creation; validation rejects password arguments',async()=>{
 const f=fixture('Teacher','Student',[],false),tools=runtimeTools(f.root,product);
 assert.equal(tools.enabled('password-vault'),false);assert.equal(tools.specs().some((s:any)=>s.name==='password-vault'),false);
 assert.equal((await tools.execute('password-vault',{action:'list'})).ok,false);
 assert.equal(readdirSync(f.root).includes('private'),false);
 const stock=mkdtempSync(join(process.env.TMPDIR!,'augment-vault-stock-'));const mods=new ModRegistry(join(product,'mods'),stock);assert.equal(mods.statuses().find((x:any)=>x.id==='password-vault').running,false);
});

test('encrypted persistence, masked public metadata, local CRUD revisions and tombstones',async()=>{
 const f=fixture(),v=new Vault(f.root),entry=v.save(cred());
 assert.equal(entry.has_password,true);assert.equal(JSON.stringify(entry).includes(secret),false);
 assert.throws(()=>v.save(cred(newSecret),entry.id,0));
 const next=v.save(cred(newSecret),entry.id,entry.revision);assert.equal(next.revision,2);v.close();
 const reopened=new Vault(f.root);assert.equal(reopened.use(entry.id,(c:any)=>c.password===newSecret),true);
 assert.throws(()=>reopened.remove(entry.id,1));assert.equal(reopened.remove(entry.id,2).deleted,true);assert.equal(reopened.get(entry.id),undefined);assert.throws(()=>reopened.save(cred(),entry.id,0));reopened.close();
 assert.equal(lstatSync(join(f.root,'data/password-vault/key')).mode&0o777,0o600);scan(f.root,[secret,newSecret]);
 const corrupt=fixture(),x=new Vault(corrupt.root);x.save(cred());x.close();chmodSync(join(corrupt.root,'data/password-vault/key'),0o644);assert.throws(()=>new Vault(corrupt.root));
});

test('ordinary tool path: list/query/get/delete, private entry unavailable, injected password refused',async()=>{
 const f=fixture(),v=new Vault(f.root),e=v.save(cred());v.close();const t=runtimeTools(f.root,product);await t.execute('load-skill',{name:'password-vault-use'});
 for(const args of [{action:'list'},{action:'get',id:e.id},{action:'query',query:'Synthetic'}]){const r=await t.execute('password-vault',args);assert.equal(r.ok,true);assert.equal(JSON.stringify(r).includes(secret),false);}
 assert.equal((await t.execute('password-vault',{action:'add',title:'test',target:'test'})).ok,false);
 assert.equal((await t.execute('password-vault',{action:'update',id:e.id,revision:1,password:secret})).ok,false);
 assert.equal((await t.execute('password-vault',{action:'delete',id:e.id,revision:0})).ok,false);
 assert.equal((await t.execute('password-vault',{action:'delete',id:e.id,revision:1})).ok,true);
});

test('actual HTTP Basic and form login; reflected/encoded passwords, headers and redirects withheld',async()=>{
 const f=fixture(),v=new Vault(f.root);let basic=0,form=0;
 const service=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const c of req)chunks.push(c);if(req.url==='/basic'&&req.headers.authorization==='Basic '+Buffer.from('synthetic-user:'+secret).toString('base64')){basic++;res.setHeader('x-reflected-password',secret);res.end(secret+Buffer.from(secret).toString('base64'));}else if(req.url==='/form'&&new URLSearchParams(Buffer.concat(chunks).toString()).get('password')===secret){form++;res.setHeader('set-cookie','session='+secret);res.writeHead(302,{location:'http://example.invalid/'+secret});res.end(secret);}else {res.writeHead(401);res.end(secret);}});
 await new Promise<void>(r=>service.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+(service.address() as any).port;
 try{
  const a=v.save({...cred(),target:url+'/basic'}),b=v.save({...cred(),target:url+'/form'});
  const tools=runtimeTools(f.root,product);await tools.execute('load-skill',{name:'password-vault-use'});const first=await tools.execute('password-vault',{action:'http-basic',id:a.id}),second=await tools.execute('password-vault',{action:'http-form',id:b.id});
  assert.equal((first.data as any).status,200);assert.equal((second.data as any).status,302);assert.equal(basic,1);assert.equal(form,1);
  for(const n of [secret,Buffer.from(secret).toString('base64')])assert.equal(JSON.stringify([first,second]).includes(n),false);
  const bad=v.save({...cred(),target:'http://example.invalid/'+secret});await assert.rejects(httpUse(v,bad.id,'basic'),(e:any)=>!e.message.includes(secret));
 }finally{service.closeAllConnections();await new Promise<void>(r=>service.close(()=>r()));v.close();}
});

test('levels 1–4 deny private file/alias reads and shells hide private; Level5 honest full-account limit',()=>{
 const f=fixture(),v=new Vault(f.root);v.save(cred());v.close();const file=join(f.root,'data/password-vault/key');symlinkSync(file,join(f.root,'workspace/alias'));
 for(const level of [1,2,3,4]){const p=new AccessPolicy(f.root,{level,paths:f.root,exclude:''});assert.throws(()=>p.check(file));assert.throws(()=>p.check(join(f.root,'workspace/alias')));const s=p.shell('test ! -f '+JSON.stringify(file),join(f.root,'workspace'));const out=spawnSync(s.executable,s.args,{env:s.env,encoding:'utf8'});assert.equal(out.status,0,out.stderr);}
 const p=new AccessPolicy(f.root,{level:5,paths:'',exclude:''});assert.equal(p.check(file),file);
});

test('authenticated encryption rejects ciphertext tampering, wrong keys and identity binding',()=>{
 const key=Buffer.from(crypto.getRandomValues(new Uint8Array(32))),other=Buffer.from(crypto.getRandomValues(new Uint8Array(32))),body=seal(key,cred(),'Teacher:Student');
 assert.equal(unseal(key,body,'Teacher:Student').password,secret);
 assert.throws(()=>unseal(other,body,'Teacher:Student'));assert.throws(()=>unseal(key,body,'Student:Teacher'));
 const damaged=Buffer.from(body,'base64url');damaged[damaged.length-1]^=1;assert.throws(()=>unseal(key,damaged.toString('base64url'),'Teacher:Student'));
});

test('receiver authenticated lineage, replay idempotency, conflicting operation and stale revision denial',()=>{
 const f=fixture(),v=new Vault(f.root),id=copiedID('Teacher','source-1'),input={sender:'Teacher',recipient:'Student',action:'teach',id,operation:'op-1',expected:0,source_id:'source-1',source_revision:1,credential:cred()};
 const r=v.receive('Teacher','Student',input,false);assert.deepEqual(v.receive('Teacher','Student',input,false),r);assert.equal(v.list().length,1);
 assert.throws(()=>v.receive('Teacher','Student',{...input,credential:cred(newSecret)},false));
 assert.throws(()=>v.receive('Teacher','Student',{...input,operation:'op-2',expected:0,source_revision:2},false));
 assert.throws(()=>v.receive('Teacher','Student',{...input,sender:'Boss'},true));
 assert.throws(()=>v.receive('Teacher','Student',{sender:'Teacher',recipient:'Student',action:'delete',id,operation:'del',expected:1},false));
 v.remove(id,1);assert.deepEqual(v.receive('Teacher','Student',input,false),r);assert.equal(v.get(id),undefined);v.close();scan(f.root,[secret,newSecret]);
});

test('two isolated runtime processes: negotiated teach/update, metadata management, directional denials, delete readback and offline failure',async()=>{
 let logins=0,operations=0;const ticket='PVE:'+crypto.randomUUID(),csrf=crypto.randomUUID();
 const login=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const c of req)chunks.push(c);const body=Buffer.concat(chunks).toString();res.setHeader('content-type','application/json');
  if(req.url==='/api2/json/access/ticket'&&[secret,newSecret].includes(new URLSearchParams(body).get('password')??'')){logins++;res.end(JSON.stringify({data:{ticket,CSRFPreventionToken:csrf}}));}
  else if(req.headers.cookie==='PVEAuthCookie='+ticket){if(req.method==='POST'){if(req.headers.csrfpreventiontoken!==csrf){res.writeHead(403);res.end('{}');return;}operations++;}res.end(JSON.stringify({data:{operations,node:'synthetic-proxmox',reflected:secret,ticket}}));}
  else {res.writeHead(401);res.end('{}');}});
 await new Promise<void>(r=>login.listen(0,'127.0.0.1',r));const loginURL='http://127.0.0.1:'+(login.address() as any).port+'/api2/json/access/ticket';
 const teacher=fixture(),student=fixture('Student','Teacher',['Teacher']);const env={...process.env,AUGMENT_VAULT_PRODUCT:product,AUGMENT_A2A_T_S:'synthetic-directed-teacher-student-token',AUGMENT_A2A_S_T:'synthetic-directed-student-teacher-token'};
 async function start(root:string){const child=spawn(process.execPath,[fileURLToPath(new URL('./password-vault-peer.ts',import.meta.url)),root],{env,stdio:['pipe','pipe','pipe']});let errors='';child.stderr.on('data',c=>errors+=c);const url=await new Promise<string>((r,j)=>{let out='';child.stdout.on('data',c=>{out+=c;if(out.includes('\n'))r(out.trim());});child.once('exit',()=>j(Error(errors)));setTimeout(()=>j(Error('peer start timeout')),10000).unref();});return {child,url,errors:()=>errors};}
 const a=await start(teacher.root),b=await start(student.root);
 teacher.config.peers.Student.url=b.url;student.config.peers.Teacher.url=a.url;
 for(const f of [teacher,student])writeFileSync(join(f.root,'config/a2a.toml'),stringify(f.config));
 const t=runtimeTools(teacher.root,product),s=runtimeTools(student.root,product),v=new Vault(teacher.root),source=v.save({... (privateCredential??cred()),target:loginURL});v.close();
 const receipts:any[]=[];
 async function native(tools:any,args:any){const keys=['AUGMENT_A2A_T_S','AUGMENT_A2A_S_T'],before=keys.map(k=>process.env[k]);keys.forEach(k=>process.env[k]=(env as any)[k]);try{await tools.execute('load-skill',{name:'password-vault-use'});const r=await tools.execute('password-vault',args);assert.equal(r.ok,true,JSON.stringify(r));receipts.push(r);return r.data;}finally{keys.forEach((k,i)=>before[i]===undefined?delete process.env[k]:process.env[k]=before[i]);}}
 try{
  const noAuth=await fetch(b.url+'password-vault',{method:'POST',body:'{}'});assert.equal(noAuth.status,401);
  const wrongAuth=await fetch(b.url+'password-vault',{method:'POST',headers:{authorization:'Bearer wrong-synthetic-token'},body:'{}'});assert.equal(wrongAuth.status,401);
  const actualFetch=globalThis.fetch,wire:string[]=[];let posts=0;
  globalThis.fetch=async(input:any,init:any)=>{if(init?.method==='POST'){wire.push(init.body);posts++;}const response=await actualFetch(input,init);if(posts===2&&init?.method==='POST'){await response.body?.cancel();throw Error('Synthetic lost first write receipt');}return response;};
  try{await assert.rejects(remote(t,'Student','teach',undefined,source.id,env));}finally{globalThis.fetch=actualFetch;}
  for(const n of [secret,newSecret])assert.equal(wire.join('').includes(n),false);
  receipts.push(await remote(t,'Student','teach',undefined,source.id,env));const dest=receipts.at(-1).entry;
  assert.equal(dest.id,copiedID('Teacher',source.id));assert.equal(receipts.at(-1).verified,true);
  assert.equal((await native(s,{action:'http-login',id:dest.id})).session_ready,true);
  const op=await native(s,{action:'http-request',id:dest.id,path:'/api2/json/nodes/synthetic/config',method:'POST',body:'description=updated',fields:['/data/operations']});assert.equal(op.selected['/data/operations'],1);
  scan(student.root,[ticket,csrf,secret,newSecret]);
  const check=await native(runtimeTools(student.root,product),{action:'http-request',id:dest.id,path:'/api2/json/nodes',fields:['/data/node','/data/operations']});assert.equal(check.selected['/data/node'],'synthetic-proxmox');assert.equal(check.selected['/data/operations'],1);
  const childCode=`import {runtimeTools} from ${JSON.stringify(pathToFileURL(join(product,'mods/a2a/context.ts')).href)};const tools=runtimeTools(${JSON.stringify(student.root)},${JSON.stringify(product)});await tools.execute('load-skill',{name:'password-vault-use'});console.log(JSON.stringify(await tools.execute('password-vault',${JSON.stringify({action:'http-request',id:dest.id,path:'/api2/json/nodes',fields:['/data/operations']})})));`;
  const continued=await new Promise<any>((resolve,reject)=>{const p=spawn(process.execPath,['--input-type=module','-e',childCode],{stdio:['ignore','pipe','pipe']});let output='',errors='';p.stdout.on('data',c=>output+=c);p.stderr.on('data',c=>errors+=c);p.on('exit',code=>{if(code!==0)reject(Error('session child failed'));else{try{resolve(JSON.parse(output));}catch{reject(Error('invalid session child result'));}}});p.on('error',reject);});assert.equal(continued.ok,true);assert.equal(continued.data.selected['/data/operations'],1);receipts.push(continued);
  for(const args of [{path:'//example.invalid/api2/json/x'},{path:'/api2/json/access/ticket'},{path:'/api2/json/nodes',fields:['/data/ticket']},{path:'/api2/json/nodes',fields:['/data/reflected']}])assert.equal((await s.execute('password-vault',{action:'http-request',id:dest.id,...args})).ok,false);
  receipts.push(await remote(t,'Student','teach',undefined,source.id,env));assert.equal(receipts.at(-1).entry.revision,1);
  assert.equal((await native(t,{action:'teach',peer:'Student',id:source.id})).entry.id,dest.id);
  // Race a local update against the sender's remote preflight; never label a newer
  // secret with an older source revision or send stale metadata/credential pairs.
  let raced=false;globalThis.fetch=async(input:any,init:any)=>{const response=await actualFetch(input,init);if(init?.method==='POST'&&!raced){raced=true;const update=new Vault(teacher.root);update.save({...cred(newSecret),target:loginURL},source.id,1);update.close();}return response;};
  try{await assert.rejects(remote(t,'Student','teach',undefined,source.id,env));assert.equal(raced,true);}finally{globalThis.fetch=actualFetch;}
  receipts.push(await remote(t,'Student','teach',undefined,source.id,env));assert.equal(receipts.at(-1).entry.id,dest.id);assert.equal(receipts.at(-1).entry.revision,2);
  const read=new Vault(student.root);assert.equal(read.list().length,1);assert.equal(read.use(dest.id,(c:any)=>c.password===newSecret),true);read.close();
  assert.equal((await s.execute('password-vault',{action:'http-request',id:dest.id,path:'/api2/json/nodes'})).ok,false,'rotation invalidates session');
  assert.equal((await native(s,{action:'http-login',id:dest.id})).session_ready,true);assert.equal(logins,2);
  assert.equal((await native(s,{action:'http-request',id:dest.id,path:'/api2/json/nodes/config',method:'POST',fields:['/data/operations']})).selected['/data/operations'],2);
  assert.equal((await native(s,{action:'http-request',id:dest.id,path:'/api2/json/nodes',fields:['/data/operations']})).selected['/data/operations'],2);
  await native(s,{action:'http-logout',id:dest.id});assert.equal((await s.execute('password-vault',{action:'http-request',id:dest.id,path:'/api2/json/nodes'})).ok,false);
  receipts.push(await remote(t,'Student','list',undefined,undefined,env));assert.equal(receipts.at(-1).entries.length,1);
  await assert.rejects(remote(s,'Teacher','list',undefined,undefined,env),(e:any)=>e.code==='REMOTE_MANAGEMENT_NOT_AUTHORIZED');
  await assert.rejects(remote(s,'Teacher','delete',source.id,undefined,env,2),(e:any)=>e.code==='REMOTE_MANAGEMENT_NOT_AUTHORIZED');
  // Normal approved peers can teach back without acquiring management authority.
  const subordinate=new Vault(student.root),subentry=subordinate.save(cred());subordinate.close();
  receipts.push(await remote(s,'Teacher','teach',undefined,subentry.id,env));assert.equal(receipts.at(-1).verified,true);
  // A configured authority can update an existing unrelated subordinate entry explicitly.
  receipts.push(await remote(t,'Student','teach',subentry.id,source.id,env));assert.equal(receipts.at(-1).entry.id,subentry.id);
  await assert.rejects(remote(t,'Student','delete',dest.id,undefined,env,1));
  assert.equal((await native(t,{action:'remote-list',peer:'Student'})).entries.length,2);
  assert.equal((await native(t,{action:'remote-get',peer:'Student',remote_id:dest.id})).entry.id,dest.id);
  assert.equal((await native(t,{action:'remote-delete',peer:'Student',remote_id:dest.id,revision:2})).verified,true);
  receipts.push(await remote(t,'Student','get',dest.id,undefined,env));assert.equal(receipts.at(-1).entry,null);
  const own=new Vault(teacher.root);assert.equal(own.get(source.id).has_password,true);own.close();
  // Replay of an old successful teach cannot falsely report a deleted recipient as present.
  await assert.rejects(remote(t,'Student','teach',undefined,source.id,env));
  const newVersion=new Vault(teacher.root);newVersion.save(cred(),source.id,2);newVersion.close();
  receipts.push(await remote(t,'Student','teach',undefined,source.id,env));assert.equal(receipts.at(-1).entry.id,dest.id);assert.equal(receipts.at(-1).entry.revision,4);
  b.child.stdin.end();await new Promise(r=>b.child.once('exit',r));
  await assert.rejects(remote(t,'Student','list',undefined,undefined,env),(e:any)=>e.code!=='REMOTE_MANAGEMENT_NOT_AUTHORIZED');
  for(const n of [secret,newSecret,ticket,csrf])assert.equal(JSON.stringify(receipts).includes(n),false);
  scan(student.root,[ticket,csrf,secret,newSecret]);assert.equal(operations,2);
  peerResults.push({teacher_root:teacher.root,student_root:student.root,teacher_pid:a.child.pid,student_pid:b.child.pid,receipts,successful_recipient_http_logins:logins,encrypted_wire_requests:wire});
 }finally{
  a.child.stdin.end();if(b.child.exitCode===null)b.child.stdin.end();await new Promise(r=>a.child.once('exit',r));
  login.closeAllConnections();await new Promise<void>(r=>login.close(()=>r()));
  scan(teacher.root,[secret,newSecret]);scan(student.root,[secret,newSecret]);assert.equal((a.errors()+b.errors()).includes(secret),false);
  for(const f of [teacher,student]){const db=new DatabaseSync(join(f.root,'data/a2a/a2a.db'),{readOnly:true});for(const table of ['tasks','task_history','communications'])assert.equal((db.prepare('SELECT count(*) AS n FROM '+table).get() as any).n,0);db.close();const journal=new DatabaseSync(join(f.root,'data/a2a/backchatter.db'),{readOnly:true});assert.equal((journal.prepare('SELECT count(*) AS n FROM events').get() as any).n,0);journal.close();}
 }
});

test('incompatible peer negotiation fails before any credential POST; no prose fallback',async()=>{
 const f=fixture(),v=new Vault(f.root),e=v.save(cred());v.close();let posts=0;
 const server=createServer((req,res)=>{if(req.method==='POST')posts++;res.end(JSON.stringify({name:'Student',capabilities:{extensions:[]}}));});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));f.config.peers.Student.url='http://127.0.0.1:'+(server.address() as any).port+'/';writeFileSync(join(f.root,'config/a2a.toml'),stringify(f.config));
 try{await assert.rejects(remote(runtimeTools(f.root,product),'Student','teach',undefined,e.id,{AUGMENT_A2A_T_S:'synthetic-directed-test-token'}));assert.equal(posts,0);}finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});

test('local installation refresh preserves encrypted vault, key and owner manager settings',async()=>{
 const f=fixture(),v=new Vault(f.root),e=v.save(cred());v.close();const stage=mkdtempSync(join(process.env.TMPDIR!,'augment-vault-refresh-'));
 for(const d of ['mods','tools','skills'])mkdirSync(join(stage,d),{recursive:true});
 const {preserveInstallation}=await load('app/installation-state.ts');await preserveInstallation(f.root,stage);
 for(const name of ['data/password-vault/key','data/password-vault/vault.db','config/password-vault.toml'])assert.deepEqual(readFileSync(join(f.root,name)),readFileSync(join(stage,name)));
 const read=new Vault(stage);assert.equal(read.use(e.id,(c:any)=>c.password===secret),true);read.close();
});

test('session expiry, rejection, bounded projection, redirects and concurrent replacement fail closed',async()=>{
 const f=fixture(),v=new Vault(f.root);let mode='ok',requests=0;const ticket='ticket-'+crypto.randomUUID(),csrf='csrf-'+crypto.randomUUID();
 const service=createServer((req,res)=>{requests++;if(mode==='deny'){res.writeHead(403);res.end('{}');}else if(mode==='redirect'){res.writeHead(302,{location:'http://example.invalid/'});res.end();}else if(mode==='large')res.end(JSON.stringify({data:'x'.repeat(270000)}));else if(mode==='race'){v.save(cred(newSecret),entry.id,1);res.end('{"data":{"value":1}}');}else res.end(JSON.stringify({data:{value:1,encoded:Buffer.from(ticket).toString('base64'),csrf}}));});
 await new Promise<void>(r=>service.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+(service.address() as any).port,entry=v.save({...cred(),target:origin+'/api2/json/access/ticket'});
 const {httpRequest}=await load('mods/password-vault/http.ts');const seed=(expires=Date.now()+10000)=>v.saveSession(entry.id,1,{origin,ticket,csrf,expires});
 try{seed(Date.now()-1);await assert.rejects(httpRequest(v,entry.id,'/api2/json/nodes'));assert.equal(requests,0);seed();
  await assert.rejects(httpRequest(v,entry.id,'/api2/json/nodes','GET',undefined,['/data/encoded']));
  mode='large';await assert.rejects(httpRequest(v,entry.id,'/api2/json/nodes','GET',undefined,['/data']));
  mode='redirect';assert.equal((await httpRequest(v,entry.id,'/api2/json/nodes')).status,302);
  mode='deny';assert.equal((await httpRequest(v,entry.id,'/api2/json/nodes')).status,403);assert.equal(v.session(entry.id),undefined);
  seed();mode='race';await assert.rejects(httpRequest(v,entry.id,'/api2/json/nodes','GET',undefined,['/data/value']));assert.equal(v.session(entry.id),undefined);
  scan(f.root,[secret,newSecret,ticket,csrf]);
 }finally{service.closeAllConnections();await new Promise<void>(r=>service.close(()=>r()));v.close();}
});

test.after(()=>{if(process.env.AUGMENT_VAULT_EVIDENCE)writeFileSync(process.env.AUGMENT_VAULT_EVIDENCE,JSON.stringify({product,roots,peerResults,synthetic:true},null,2)+'\n');});
