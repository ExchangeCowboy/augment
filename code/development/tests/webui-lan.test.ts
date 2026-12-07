import test from 'node:test';
import {stringify} from 'smol-toml';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir,networkInterfaces} from 'node:os';
import {join,resolve} from 'node:path';
import {request} from 'node:http';
import {spawnSync} from 'node:child_process';
import {initializeData} from '../../app/paths.ts';
import {parseConfig} from '../../app/config.ts';
import {DemoProvider} from '../../app/providers/demo.ts';
const root=resolve(import.meta.dirname,'../..');
test('installer default copy cannot seed another installation with source-owner credentials',async()=>{
 const module=await import('../../app/installation-state.ts') as any;
 assert.equal(typeof module.packageInputAllowed,'function');
 assert.equal(module.packageInputAllowed('/source/config/webui-auth/initial-password'),false);
 assert.equal(module.packageInputAllowed('/source/config/webui-auth'),false);
 assert.equal(module.packageInputAllowed('/source/config/webui.toml'),true);
});
test('release excludes machine-local login material but ships login assets and defaults',()=>{
 const script=`import runpy; from pathlib import Path; m=runpy.run_path('development/build-release.py'); assert m['excluded'](Path('config/webui-auth/initial-password')); assert m['excluded'](Path('config/webui-auth/credential.json')); assert not m['excluded'](Path('config/webui.toml')); assert not m['excluded'](Path('app/webui/assets/login.html'))`;
 const result=spawnSync('python3',['-c',script],{cwd:root,encoding:'utf8'});assert.equal(result.status,0,result.stderr);
});
test('installation refresh preserves owner login material and edited LAN configuration',async()=>{
 const {preserveInstallation}=await import('../../app/installation-state.ts');
 const {mkdir}=await import('node:fs/promises');
 const base=await mkdtemp(join(tmpdir(),'augment-login-upgrade-')),old=join(base,'old'),stage=join(base,'stage');
 try{
  await initializeData(root,old);await initializeData(root,stage);
  await mkdir(join(old,'config/webui-auth'),{mode:0o700});
  await writeFile(join(old,'config/webui-auth/credential.json'),'synthetic-preservation-bytes',{mode:0o600});
  await writeFile(join(old,'config/webui.toml'),'bind = "127.0.0.1"\n');
  await preserveInstallation(old,stage);
  assert.equal(await readFile(join(stage,'config/webui-auth/credential.json'),'utf8'),'synthetic-preservation-bytes');
  assert.equal((await stat(join(stage,'config/webui-auth/credential.json'))).mode&0o777,0o600);
  assert.equal(await readFile(join(stage,'config/webui.toml'),'utf8'),'bind = "127.0.0.1"\n');
 }finally{await rm(base,{recursive:true,force:true});}
});
test('login and conversation ship local password/logout controls without private login markup',async()=>{
 const {JSDOM}=await import('jsdom');
 for(const page of ['index.html','admin.html']){
  const dom=new JSDOM(await readFile(join(root,'app/webui/assets',page),'utf8'));assert.ok(dom.window.document.getElementById('logout'));dom.window.close();
 }
 const dom=new JSDOM(await readFile(join(root,'app/webui/assets/login.html'),'utf8'));assert.equal(dom.window.document.querySelector('input')?.type,'password');assert.equal(dom.window.document.querySelector('#admin-status'),null);dom.window.close();
});
async function fixture(bind='127.0.0.1'){
 const dataRoot=await mkdtemp(join(tmpdir(),'augment-lan-'));await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nload-skill=true\nrun-command=true\nremember=true\n');
 await writeFile(join(dataRoot,'config/augment.toml'),'webui = true\n[onboarding]\nfirst_run = false\n');
 await writeFile(join(dataRoot,'config/webui.toml'),`bind = "${bind}"\nallowed_hosts = ["augment:9007", "augment2:9007"]\nsession_lifetime_seconds = 10\n`);
 const {startWebUI}=await import('../../app/webui/server.ts');
 const config=parseConfig({onboarding:{first_run:false},tools:{clock:false,a2a:false,cortex:false,}});await writeFile(join(dataRoot,'config/augment.toml'),stringify(config as any));
 const server=await startWebUI({root,dataRoot,config,port:0,providerFactory:()=>new DemoProvider()});
 return {server,dataRoot,close:async()=>{await server.close();await rm(dataRoot,{recursive:true,force:true});}};
}
function probe(url:string,path:string,method='GET',headers:Record<string,string>={},value?:unknown):Promise<{status:number;headers:any;body:string}>{
 return new Promise((resolve,reject)=>{const req=request(url+path,{method,headers},res=>{let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,body}));});req.on('error',reject);req.end(value===undefined?undefined:JSON.stringify(value));});
}
function post(url:string,path:string,value:unknown,headers:Record<string,string>={}){return probe(url,path,'POST',{'Content-Type':'application/json',Origin:url,...headers},value);}
test('LAN login fails closed; password files private; native authenticated Agent turn and logout',async()=>{
 const f=await fixture();try{
 const url=f.server.url;
 for(const path of ['/api/admin','/api/sessions','/assets/ui.js','/admin'])assert.ok([401,302].includes((await probe(url,path)).status));
 const login=await probe(url,'/login');assert.equal(login.status,200);assert.match(login.body,/password/);assert.doesNotMatch(login.body,/admin-status|transcript/);
 assert.equal((await probe(url,'/assets/login.js')).status,200);
 assert.equal((await post(url,'/api/login',{})).status,400);
 assert.equal((await post(url,'/api/login',{password:'incorrect'})).status,401);
 const file=join(f.dataRoot,'config/webui-auth/initial-password');
 assert.equal((await stat(file)).mode&0o777,0o600);
 assert.equal((await stat(join(f.dataRoot,'config/webui-auth/credential.json'))).mode&0o777,0o600);
 const password=(await readFile(file,'utf8')).trim();
 const success=await post(url,'/api/login',{password});assert.equal(success.status,200);assert.ok(!success.body.includes(password));
 const cookie=success.headers['set-cookie'][0].split(';')[0];assert.match(success.headers['set-cookie'][0],/HttpOnly/);assert.match(success.headers['set-cookie'][0],/SameSite=Strict/);
 const made=await post(url,'/api/sessions',{title:'Authenticated'},{Cookie:cookie});assert.equal(made.status,201);const id=JSON.parse(made.body).id;
 assert.equal((await post(url,`/api/sessions/${id}/turn`,{message:'Run demo'},{Cookie:cookie})).status,202);
 let history:any;for(let i=0;i<100;i++){history=JSON.parse((await probe(url,`/api/sessions/${id}`,'GET',{Cookie:cookie})).body);if(!history.busy)break;await new Promise(r=>setTimeout(r,10));}
 assert.equal(history.history.at(-1).content,'Augment command runner works.');
 assert.equal((await post(url,'/api/logout',{}, {Cookie:cookie})).status,200);
 assert.equal((await probe(url,'/api/sessions','GET',{Cookie:cookie})).status,401);
 const second=await post(url,'/api/login',{password});const expired=second.headers['set-cookie'][0].split(';')[0];await new Promise(r=>setTimeout(r,10100));
 assert.equal((await probe(url,'/api/sessions','GET',{Cookie:expired})).status,401);
 }finally{await f.close();}
});
test('validated LAN aliases use exact request authority and exact origin port; malformed Hosts rejected',async()=>{
 const ip=Object.values(networkInterfaces()).flat().find(x=>x?.family==='IPv4'&&!x.internal&&(x.address.startsWith('192.168.')||x.address.startsWith('10.')||/^172\.(1[6-9]|2\d|3[01])\./.test(x.address)))?.address;
 assert.ok(ip,'Actual LAN interface required for acceptance');const f=await fixture(ip);try{
 const url=f.server.url;assert.equal(new URL(url).hostname,ip);
 const password=(await readFile(join(f.dataRoot,'config/webui-auth/initial-password'),'utf8')).trim();
 for(const host of ['augment:9007','augment2:9007',new URL(url).host]){
 const response=await post(url,'/api/login',{password},{Host:host,Origin:'http://'+host});assert.equal(response.status,200);
 const cookie=response.headers['set-cookie'][0].split(';')[0];
 assert.equal((await probe(url,'/api/admin','GET',{Host:host,Cookie:cookie})).status,200);
 assert.equal((await post(url,'/api/sessions',{title:'Alias'},{Host:host,Origin:'http://'+host,Cookie:cookie})).status,201);
 assert.equal((await post(url,'/api/sessions',{title:'No'},{Host:host,Origin:'http://'+host.replace(/:\d+$/,'') ,Cookie:cookie})).status,403);
 }
 for(const host of ['evil.example:9007','augment:9008','augment:09007','augment:9007@evil','augment.:9007','AUGMENT:9007','127.1:9007','augment:9007/path'])assert.equal((await probe(url,'/login','GET',{Host:host})).status,403,host);
 assert.equal((await post(url,'/api/login',{password},{Origin:'http://evil.example:9007'})).status,403);
 assert.equal((await probe(url,'/api/login','POST',{'Content-Type':'application/json'},{password})).status,403);
 }finally{await f.close();}
});
test('login rate limit is enforced before expensive verification',async()=>{const f=await fixture();try{const codes=[];for(let i=0;i<7;i++)codes.push((await post(f.server.url,'/api/login',{password:'wrong'})).status);assert.ok(codes.includes(429));}finally{await f.close();}});
test('restart preserves unexpired hashed sessions and refuses exposed secret files',async()=>{
 const f=await fixture();let again:any;try{
  const passwordFile=join(f.dataRoot,'config/webui-auth/initial-password'),password=(await readFile(passwordFile,'utf8')).trim();
  const signed=await post(f.server.url,'/api/login',{password}),cookie=signed.headers['set-cookie'][0].split(';')[0];await f.server.close();
  const {startWebUI}=await import('../../app/webui/server.ts');const options={root,dataRoot:f.dataRoot,config:parseConfig({}),port:0};
  again=await startWebUI(options);assert.equal((await probe(again.url,'/api/sessions','GET',{Cookie:cookie})).status,200);assert.equal((await readFile(passwordFile,'utf8')).trim(),password);await again.close();
  const {chmod}=await import('node:fs/promises');await chmod(passwordFile,0o644);
  await assert.rejects(startWebUI(options).then(server=>{again=server;return server;}),/owner-only/);
 }finally{await again?.close();await f.close();}
});
test('private bind config refuses wildcard/public/invalid authorities and seeds create-only',async()=>{
 const {loadWebUIConfig}=await import('../../app/webui/config.ts');
 const dir=await mkdtemp(join(tmpdir(),'augment-bind-'));try{
 for(const bind of ['0.0.0.0','::','8.8.8.8','127.1','192.168.1.1@evil']){await writeFile(join(dir,'webui.toml'),`bind = "${bind}"\n`);await assert.rejects(loadWebUIConfig(dir));}
 await writeFile(join(dir,'webui.toml'),'bind = "127.0.0.1"\nallowed_hosts = ["augment:09007"]\n');await assert.rejects(loadWebUIConfig(dir));
 await writeFile(join(dir,'webui.toml'),'bind = "127.0.0.1"\n');assert.equal((await loadWebUIConfig(dir)).bind,'127.0.0.1');
 await initializeData(root,dir);assert.equal(await readFile(join(dir,'webui.toml'),'utf8'),'bind = "127.0.0.1"\n');
 }finally{await rm(dir,{recursive:true,force:true});}
});
