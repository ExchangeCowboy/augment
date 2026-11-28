import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {parseConfig} from '../../app/config.ts';
import {runSetup} from '../../app/setup.ts';
import {discoverModels} from '../../app/model-discovery.ts';
import {initializeData} from '../../app/paths.ts';

test('normal runtime configuration accepts private LAN IP and hostname HTTP, rejects public HTTP and URL credentials',()=>{
 for(const host of ['192.168.100.20','10.0.0.2','172.16.2.3','llm','llm.lan','llm.local','llm.home.arpa','[fd00::1]'])assert.doesNotThrow(()=>parseConfig({provider:{type:'openai-compatible',model:'Exact/ID:Q4',base_url:`http://${host}:1234/v1`}}),host);
 for(const url of ['http://8.8.8.8/v1','http://example.com/v1','http://user:pass@llm/v1','http://llm/v1?key=x','ftp://llm/v1'])assert.throws(()=>parseConfig({provider:{type:'openai-compatible',model:'id',base_url:url}}),url);
});
test('local installer asks URL before model and selects exact discovered ID with optional private key',async()=>{
 const root=await mkdtemp(join(tmpdir(),'installer-discovery-'));const seen:string[]=[];let requests=0;
 const server=createServer((req,res)=>{requests++;assert.equal(req.url,'/v1/models');assert.equal(req.headers.authorization,'Bearer fixture-private-key');res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[{id:'First/ID:Q4'},{id:' Second/ID:Q8 '}]}));});
 await new Promise<void>(r=>server.listen(0,'0.0.0.0',r));
 const address=server.address() as {port:number};process.env.AUGMENT_FIXTURE_KEY='fixture-private-key';
 try{await initializeData(resolve('.'),root);const output:string[]=[];
 await runSetup(join(root,'config/augment.toml'),async q=>{seen.push(q);return q.startsWith('Connection')?'3':q.startsWith('Base URL')?`http://127.0.0.1:${address.port}/v1`:q.startsWith('API key')?'AUGMENT_FIXTURE_KEY':q.startsWith('Choose model')?'2':q.startsWith('Save')?'yes':'';},s=>output.push(s),{installer:true,fresh:true});
 assert.ok(seen.findIndex(q=>q.startsWith('Base URL'))<seen.findIndex(q=>q.startsWith('Choose model')),seen.join('\n'));
 assert.equal(requests,1);assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/ Second\/ID:Q8 /);assert.ok(!output.join('').includes('fixture-private-key'));
 }finally{delete process.env.AUGMENT_FIXTURE_KEY;server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));await rm(root,{recursive:true,force:true});}
});
test('model discovery bounds, timeout, redirects and malformed metadata fall back without leaking response text',async()=>{
 const server=createServer((req,res)=>{
  if(req.url==='/slow/models')return;
  if(req.url==='/redirect/models'){res.writeHead(302,{Location:'/valid/models'});res.end();return;}
  if(req.url==='/large/models'){res.end('x'.repeat(262145));return;}
  if(req.url==='/many/models'){res.end(JSON.stringify({data:Array.from({length:257},()=>({id:'x'}))}));return;}
  if(req.url==='/bad/models'){res.end(JSON.stringify({data:[{id:'bad\u001b[31m'}]}));return;}
  res.writeHead(401);res.end('fixture-secret-response');
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const {port}=server.address() as {port:number};
 try{for(const path of ['slow','redirect','large','many','bad','denied'])assert.deepEqual(await discoverModels(`http://127.0.0.1:${port}/${path}`,undefined,80),[],path);}
 finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});

test('installer only installs the harness; setup, auth, services and chat remain separate',async()=>{
 const text=await readFile('app/install.ts','utf8');assert.doesNotMatch(text,/unsandboxed alpha|Security levels 1|Only continue on a trusted/);
 assert.match(text,/await installHarness\(product\)/);
 assert.doesNotMatch(text,/runSetup|requireChatGPTLogin|installService\(|spawn\(/);
 const bootstrap=await readFile('development/distribution/bootstrap.sh','utf8');assert.doesNotMatch(bootstrap,/Trusted host-account|HTTP download is not authenticated/);
});
