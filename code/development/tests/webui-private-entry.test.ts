import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const product=resolve(process.env.AUGMENT_TEST_PRODUCT??resolve(import.meta.dirname,'../..'));
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {initializeData}=await load('app/paths.ts'),{loadConfig}=await load('app/config.ts'),{startWebUI}=await load('app/webui/server.ts'),{Vault}=await load('mods/vault/store.ts');
const pause=()=>new Promise(r=>setTimeout(r,20));
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'webui-private-'));await initializeData(product,root);
 await writeFile(join(root,'config/augment.toml'),'webui=true\n[access]\nlevel=5\n[onboarding]\nfirst_run=false\n[skill_learning]\nbackground=false\nforeground=false\n');
 await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=true\n');
 await writeFile(join(root,'config/mods.toml'),'[mods]\nvault=true\nremember=true\ndiagnostics=true\n');
 const requests:string[]=[];
 const server=await startWebUI({root:product,dataRoot:root,port:0,config:await loadConfig(join(root,'config/augment.toml')),providerFactory:()=>{let step=0;return {async next(input:any){requests.push(JSON.stringify({history:input.history,instructions:input.instructions,tools:input.tools}));return step++===0?{kind:'tool',tool:'vault',arguments:{action:'add',type:'local',friendlyname:'Synthetic private fixture'}}:{kind:'reply',message:'Offline vault flow complete'};}};}});
 const password=(await readFile(server.passwordFile,'utf8')).trim();
 const login=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});
 const cookie=login.headers.get('set-cookie')!.split(';')[0];
 const request=(path:string,value?:unknown,headers:Record<string,string>={})=>fetch(server.url+path,{method:value===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:server.url,'Content-Type':'application/json',...headers},...(value===undefined?{}:{body:JSON.stringify(value)})});
 const api=async(path:string,value?:unknown)=>{const r=await request(path,value);assert.ok(r.ok,'HTTP '+r.status);return r.json();};
 const create=async()=>{const m=await api('/api/sessions',{title:'Private fixture'});return '/api/sessions/'+m.id;};
 const until=async(fn:()=>Promise<any>)=>{for(let i=0;i<200;i++){const value=await fn();if(value)return value;await pause();}throw Error('Fixture timed out');};
 const turn=async(path:string)=>{await api(path+'/turn',{message:'Save synthetic local login'});return until(async()=>{const prompt=(await api(path+'/private-entry')).prompt;if(prompt)return prompt;const state=await api(path);if(!state.busy)throw Error('Private prompt missing: '+JSON.stringify(state));return null;});};
 const done=async(path:string)=>until(async()=>{const m=await api(path);return !m.busy&&m;});
 return {root,server,requests,request,api,create,until,turn,done,async close(){await server.close();await rm(root,{recursive:true,force:true});}};
}
async function noPlaintext(root:string,secret:string):Promise<void>{for(const name of await readdir(root,{withFileTypes:true})){const p=join(root,name.name);if(name.isDirectory())await noPlaintext(p,secret);else if(name.isFile())assert.equal((await readFile(p)).includes(Buffer.from(secret)),false,'No secret in '+name.name);}}
test('native private save is authenticated, same-origin, conversation/turn bound, single-use and absent from model/history/activity/logs',async()=>{
 const f=await fixture();try{
  const a=await f.create(),b=await f.create();const [pa,pb]=await Promise.all([f.turn(a),f.turn(b)]);assert.equal(pa.kind,'credentials');assert.notEqual(pa.id,pb.id);
  const secret='synthetic-browser-'+randomUUID(),answer={id:pa.id,username:'fixture-user',password:secret};
  assert.equal((await f.request(a+'/private-entry',answer,{Cookie:''})).status,401);
  assert.equal((await f.request(a+'/private-entry',answer,{Origin:'http://foreign.invalid'})).status,403);
  assert.equal((await f.request(a+'/private-entry',answer,{Origin:''})).status,403);
  assert.equal((await f.request(b+'/private-entry',answer)).status,409);
  assert.equal((await f.request(a+'/private-entry',{...answer,password:''})).status,400);
  assert.equal((await f.request(a+'/private-entry',{...answer,extra:secret})).status,400);
  assert.equal((await f.api(a+'/private-entry')).prompt.id,pa.id);
  assert.deepEqual(await f.api(a+'/private-entry',answer),{accepted:true});
  assert.equal((await f.request(a+'/private-entry',answer)).status,409);
  const done=await f.done(a);assert.equal(done.error,null);assert.equal(done.completed,1);assert.equal((await f.api(a+'/private-entry')).prompt,null);
  const v=new Vault(f.root);try{const entries=v.list();assert.equal(entries.length,1);await v.use(entries[0].id,async(c:any)=>{assert.equal(c.password===secret,true);});}finally{v.close();}
  assert.equal(JSON.stringify(done).includes(secret),false);assert.equal(f.requests.join('').includes(secret),false);
  await f.api(b+'/private-entry',{id:pb.id,cancel:true});await f.done(b);await noPlaintext(f.root,secret);
 }finally{await f.close();}
});
test('cancel, Stop and shutdown settle private entry without saving or reusing stale prompts',async()=>{
 const f=await fixture();try{
  const a=await f.create();let prompt=await f.turn(a);await f.api(a+'/private-entry',{id:prompt.id,cancel:true});await f.done(a);
  const old=prompt.id;prompt=await f.turn(a);assert.notEqual(prompt.id,old);assert.equal((await f.request(a+'/private-entry',{id:old,username:'fixture',password:'synthetic-only'})).status,409);
  await f.api(a+'/interrupt',{});assert.match((await f.done(a)).error,/interrupted/);assert.equal((await f.api(a+'/private-entry')).prompt,null);
  await f.turn(a);await Promise.race([f.server.close(),new Promise((_,reject)=>setTimeout(()=>reject(Error('Shutdown stuck')),3000).unref())]);
  const v=new Vault(f.root);try{assert.equal(v.list().length,0);}finally{v.close();}
 }finally{await f.close();}
});
test('draining an admitted private prompt permits cancellation instead of deadlocking',async()=>{
 const f=await fixture();try{
  const a=await f.create(),p=await f.turn(a);const drained=f.server.drain();
  assert.equal((await f.request(a+'/turn',{message:'must not start'})).status,503);
  await f.api(a+'/private-entry',{id:p.id,cancel:true});await drained;
  const v=new Vault(f.root);try{assert.equal(v.list().length,0);}finally{v.close();}
 }finally{await f.close();}
});
