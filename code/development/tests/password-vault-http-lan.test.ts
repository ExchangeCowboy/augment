import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createServer as tlsServer} from 'node:https';
import dns from 'node:dns/promises';
import {syncBuiltinESMExports} from 'node:module';
import {networkInterfaces} from 'node:os';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,lstatSync,writeFileSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??fileURLToPath(new URL('../../',import.meta.url)));
const load=async(p:string)=>import(pathToFileURL(join(product,p)).href);
const {Vault}=await load('mods/password-vault/store.ts');
const {runtimeTools}=await load('mods/a2a/context.ts');
const {privateAddress}=await load('mods/password-vault/http-transport.ts');
const host=Object.values(networkInterfaces()).flat().find(a=>a&&a.family==='IPv4'&&!a.internal&&a.address.startsWith('192.168.1.'))?.address;
assert.ok(host,'actual private LAN interface required; do not replace with loopback');
const secret=crypto.randomUUID(),wrong=crypto.randomUUID(),roots:string[]=[],receipts:any[]=[];
function fixture(){const root=mkdtempSync(join(process.env.TMPDIR!,'vault-http-lan-'));roots.push(root);mkdirSync(join(root,'config'));writeFileSync(join(root,'config/mods.toml'),'[mods]\npassword-vault=true\n');writeFileSync(join(root,'config/augment.toml'),'[access]\nlevel=3\n');return {root,v:new Vault(root),tools:runtimeTools(root,product)};}
async function native(f:any,target:string,password=secret,args:any={}){const e=f.v.save({title:'Synthetic LAN HTTP',target,username:'fixture-user',password});const loaded=await f.tools.execute('load-skill',{name:'password-vault-use'});assert.equal(loaded.ok,true,loaded.error);const r=await f.tools.execute('password-vault',{action:'http-basic',id:e.id,...args});receipts.push(r);return r;}
async function listen(s:any){await new Promise<void>(r=>s.listen(0,host,r));return (s.address() as any).port;}
async function close(s:any){s.closeAllConnections();await new Promise<void>(r=>s.close(()=>r()));}

test('actual nonloopback LAN Basic challenge, correct 200, wrong 401, form, redirects and safe errors',async()=>{
 const f=fixture();let accepted=0,denied=0,forwarded=0;
 const sink=createServer((_req,res)=>{forwarded++;res.end();});const sinkPort=await listen(sink);
 const s=createServer(async(req,res)=>{
  if(req.url==='/hang')return;
  if(req.url==='/redirect'){res.writeHead(302,{location:`http://${host}:${sinkPort}/`+secret});res.end(secret);return;}
  const chunks:Buffer[]=[];for await(const c of req)chunks.push(c);
  const auth=req.url==='/form'?new URLSearchParams(Buffer.concat(chunks).toString()).get('password')===secret:req.headers.authorization==='Basic '+Buffer.from('fixture-user:'+secret).toString('base64');
  if(auth){accepted++;res.setHeader('set-cookie','private='+secret);res.end(secret+Buffer.from(secret).toString('base64'));}
  else{denied++;res.writeHead(401,{'www-authenticate':'Basic realm="synthetic"'});res.end(secret);}
 });const port=await listen(s),origin=`http://${host}:${port}`;
 try{
  const challenge=await fetch(origin);assert.equal(challenge.status,401);assert.match(challenge.headers.get('www-authenticate')!,/Basic/);await challenge.body?.cancel();
  assert.equal((await native(f,origin)).data.status,200);
  const bad=await native(f,origin,wrong);assert.equal(bad.data.status,401);assert.equal(bad.data.diagnostic.code,'auth_rejected');
  assert.equal((await native(f,origin+'/form',secret,{action:'http-form'})).data.status,200);
  const redirect=await native(f,origin+'/redirect');assert.equal(redirect.data.diagnostic.code,'redirect_blocked');assert.equal(redirect.data.redirect_followed,false);assert.equal(forwarded,0);
  for(const [url,code] of [['not a URL?password='+secret,'invalid_url'],['ftp://example.invalid','invalid_protocol'],['http://fixture-user:'+secret+'@'+host,'invalid_url'],['http://8.8.8.8/?password='+secret,'http_endpoint_policy'],['http://[::ffff:808:808]/','http_endpoint_policy'],['http://does-not-exist.invalid','dns_failure']]){const r=await native(f,url);assert.equal(r.ok,false);assert.equal(r.code,code);}
  const invalid=await native(f,origin,secret,{method:'TRACE'});assert.equal(invalid.ok,false);assert.match(invalid.error,/^Invalid password-vault call\. arguments\.method: expected /);assert.equal(accepted,2);assert.equal(denied,2);
  const timeout=await native(f,origin+'/hang');assert.equal(timeout.code,'timeout');
  assert.equal(accepted,2);assert.equal(denied,2);
 }finally{await close(s);await close(sink);f.v.close();}
 const unreachable=fixture();try{const r=await native(unreachable,origin);assert.equal(r.code,'unreachable');}finally{unreachable.v.close();}
});

test('resolved private hostname pinned once; mixed/public answers blocked without auth or second lookup',async()=>{
 const f=fixture();let hits=0,calls=0;
 const s=createServer((_req,res)=>{hits++;res.end();});const port=await listen(s),original=dns.lookup;
 try{
  dns.lookup=(async()=>{calls++;return calls===1?[{address:host!,family:4}]:[{address:'8.8.8.8',family:4}];}) as any;syncBuiltinESMExports();
  assert.equal((await native(f,`http://synthetic-private.invalid:${port}`)).data.status,200);assert.equal(calls,1);assert.equal(hits,1);
  dns.lookup=(async()=>[{address:host!,family:4},{address:'8.8.8.8',family:4}]) as any;syncBuiltinESMExports();
  assert.equal((await native(f,`http://synthetic-mixed.invalid:${port}`)).code,'http_endpoint_policy');assert.equal(hits,1);
  for(const address of ['10.1.2.3','172.16.0.1','172.31.255.1','192.168.1.1','127.22.1.1','::1','fd00::1','fc01::1'])assert.equal(privateAddress(address),true,address);
  for(const address of ['0.0.0.0','169.254.1.1','172.32.0.1','192.169.0.1','8.8.8.8','fe80::1','::','::ffff:192.168.1.1','2001:4860:4860::8888'])assert.equal(privateAddress(address),false,address);
 }finally{dns.lookup=original;syncBuiltinESMExports();await close(s);f.v.close();}
});

test('real self-signed HTTPS stays rejected with fixed actionable TLS diagnostic',async()=>{
 const f=fixture(),dir=mkdtempSync(join(process.env.TMPDIR!,'vault-http-tls-'));
 const cert=join(dir,'cert.pem'),key=join(dir,'key.pem');assert.equal(spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:'+host],{stdio:'ignore'}).status,0);
 let hits=0;const s=tlsServer({key:readFileSync(key),cert:readFileSync(cert)},(_req,res)=>{hits++;res.end();});const port=await listen(s);
 try{const r=await native(f,`https://${host}:${port}/?password=${secret}`);assert.equal(r.ok,false);assert.equal(r.code,'tls_trust');assert.equal(hits,0);
  const script=`import {httpFetch} from ${JSON.stringify(pathToFileURL(join(product,'mods/password-vault/http-transport.ts')).href)};const r=await httpFetch(new URL(${JSON.stringify('https://'+host+':'+port)}),{method:'GET',headers:{}});await r.body?.cancel();console.log(r.status);`;
  const child=spawn(process.execPath,['--input-type=module','-e',script],{env:{...process.env,NODE_EXTRA_CA_CERTS:cert},stdio:['ignore','pipe','pipe']});let out='',err='';child.stdout.on('data',c=>out+=c);child.stderr.on('data',c=>err+=c);const exit=await new Promise(r=>child.on('exit',r));assert.equal(exit,0,err);assert.equal(out.trim(),'200');assert.equal(hits,1);}finally{await close(s);f.v.close();}
});

test.after(()=>{
 const needles=[secret,wrong,Buffer.from(secret).toString('base64'),Buffer.from('fixture-user:'+secret).toString('base64'),encodeURIComponent(secret)];
 for(const n of needles){assert.equal(JSON.stringify(receipts).includes(n),false);for(const root of roots)for(const p of readdirSync(root,{recursive:true}) as string[]){const file=join(root,p);if(lstatSync(file).isFile())assert.equal(readFileSync(file).includes(Buffer.from(n)),false,'secret in '+p);}}
 if(process.env.AUGMENT_HTTP_EVIDENCE)writeFileSync(process.env.AUGMENT_HTTP_EVIDENCE,JSON.stringify({product,host,synthetic:true,roots,receipts,secretsAbsent:true},null,2)+'\n');
});
