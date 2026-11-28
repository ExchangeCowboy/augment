import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,stat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {runConfig,type ConfigIO} from '../../app/config-command.ts';
import {ConfigCancelled} from '../../app/config-terminal.ts';

async function fixture(source:string){const root=await mkdtemp(join(tmpdir(),'augment-reuse-'));await mkdir(join(root,'config'));await writeFile(join(root,'config/augment.toml'),source);return root;}
function io(answers:string[],messages:string[]=[]):ConfigIO{return {select:async()=>messages.some(m=>m==='custom')?'openai-compatible':'codex',radio:async(title,rows)=>{messages.push(title);if(!answers.length)throw new ConfigCancelled();const answer=answers.shift()!;const id=title.includes('configuration')?'existing':answer===''?'keep':answer==='0'?'default':String(Number(answer)-1);assert(rows.some(r=>r.id===id));return id;},ask:async prompt=>{messages.push(prompt);if(!answers.length)throw new ConfigCancelled();return answers.shift()!;},print:s=>messages.push(s),ports:()=>{throw Error('No port setup');},external:async()=>{throw Error('No interactive auth');},check(){}};}
const codex='# owner comment\nwebui = false\n["provider"] # keep header\nmodel = "old" # keep choice note\n[tools]\nremember = false\n';
const models=async()=>[{model:'new',isDefault:false}];
test('legacy Codex model-only validates auth, changes only model, keeps blank/default and skips setup/service',async()=>{
 const root=await fixture(codex);let verified=0;const options={verifyCodex:async()=>{verified++;},models,codex:async()=>{throw Error('Must not sign in');},service:async()=>{throw Error('Must not configure service');}};
 try{
  await runConfig(root,root,io(['','1']),options);assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),codex.replace('"old"','"new"'));assert.equal(verified,1);
  const before=await readFile(join(root,'config/augment.toml'),'utf8');await runConfig(root,root,io(['1','']),options);assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),before);
  await runConfig(root,root,io(['1','0']),options);assert(!/model\s*=/.test(await readFile(join(root,'config/augment.toml'),'utf8')));assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/type = "codex"/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('model-only missing Codex auth and cancellation leave exact prior bytes',async()=>{
 const root=await fixture(codex),file=join(root,'config/augment.toml');
 try{
  await assert.rejects(runConfig(root,root,io(['1']),{verifyCodex:async()=>{throw Error('expired');},models}),/Reauthenticate with Codex.*Nothing was saved/);
  assert.equal(await readFile(file,'utf8'),codex);
  await assert.rejects(runConfig(root,root,io(['1']),{verifyCodex:async()=>{},models}),ConfigCancelled);assert.equal(await readFile(file,'utf8'),codex);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('model-only refuses concurrent settings overwrite',async()=>{
 const root=await fixture(codex),file=join(root,'config/augment.toml');const newer=codex+'# newer edit\n';
 try{await assert.rejects(runConfig(root,root,io(['1','1']),{verifyCodex:async()=>{},models:async()=>{await writeFile(file,newer);return models();}}),/changed/);assert.equal(await readFile(file,'utf8'),newer);}
 finally{await rm(root,{recursive:true,force:true});}
});
test('custom model-only reuses exact endpoint and private key, preserves all other bytes; failure/cancel unchanged',async()=>{
 const root=await fixture(''),file=join(root,'config/augment.toml'),key=join(root,'config/custom-api.key');let status=200,requests=0;
 const server=createServer((req,res)=>{requests++;assert.equal(req.url,'/v1/models');assert.equal(req.headers.authorization,'Bearer synthetic-private-key');res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify({data:[{id:'new'}]}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const source=`# keep\nwebui = false\n[provider]\ntype = "openai-compatible"\nbase_url = "http://127.0.0.1:${(server.address() as any).port}/v1" # URL\napi_key_file = ${JSON.stringify(key)}\nmodel = "old" # model\n[tools]\nremember = false\n`;
 const messages:string[]=['custom'];
 try{
  await writeFile(file,source);await writeFile(key,'synthetic-private-key\n',{mode:0o600});const prior=await stat(key);
  await runConfig(root,root,io(['1','1'],messages));assert.equal(await readFile(file,'utf8'),source.replace('"old"','"new"'));assert.equal(await readFile(key,'utf8'),'synthetic-private-key\n');const after=await stat(key);assert.equal(after.ino,prior.ino);assert.equal(after.mode&0o777,0o600);assert.equal(after.mtimeMs,prior.mtimeMs);assert(!messages.join('').includes('synthetic-private-key'));
  const before=await readFile(file,'utf8');await assert.rejects(runConfig(root,root,io(['1'],['custom'])),ConfigCancelled);assert.equal(await readFile(file,'utf8'),before);
  status=401;await assert.rejects(runConfig(root,root,io(['1'],['custom'])),/existing endpoint and authentication/);assert.equal(await readFile(file,'utf8'),before);
  await rm(key);const count=requests;await assert.rejects(runConfig(root,root,io(['1'],['custom'])),/key file is unavailable/);assert.equal(requests,count);assert.equal(await readFile(file,'utf8'),before);
 }finally{await new Promise<void>(r=>server.close(()=>r()));await rm(root,{recursive:true,force:true});}
});
test('custom model-only reuses saved environment key or unauthenticated local route',async()=>{
 const root=await fixture(''),file=join(root,'config/augment.toml');let expected:string|undefined;
 const server=createServer((req,res)=>{assert.equal(req.headers.authorization,expected);res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'new'}]}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const previous=process.env.AUGMENT_REUSE_FIXTURE_KEY;
 try{for(const keyed of [true,false]){
  expected=keyed?'Bearer synthetic-env-key':undefined;process.env.AUGMENT_REUSE_FIXTURE_KEY='synthetic-env-key';
  const source=`[provider]\ntype = "openai-compatible"\nbase_url = "http://127.0.0.1:${(server.address() as any).port}/v1"\nmodel = "old"\n${keyed?'api_key_env = "AUGMENT_REUSE_FIXTURE_KEY"\n':''}`;
  await writeFile(file,source);await runConfig(root,root,io(['1','1'],['custom']));assert.equal(await readFile(file,'utf8'),source.replace('"old"','"new"'));
 }}finally{if(previous===undefined)delete process.env.AUGMENT_REUSE_FIXTURE_KEY;else process.env.AUGMENT_REUSE_FIXTURE_KEY=previous;await new Promise<void>(r=>server.close(()=>r()));await rm(root,{recursive:true,force:true});}
});
test('configured missing key environment variable fails before unauthenticated discovery',async()=>{
 const source='[provider]\ntype = "openai-compatible"\nbase_url = "http://127.0.0.1:1/v1"\napi_key_env = "AUGMENT_MISSING_FIXTURE_KEY"\nmodel = "old"\n';const root=await fixture(source);
 try{delete process.env.AUGMENT_MISSING_FIXTURE_KEY;await assert.rejects(runConfig(root,root,io(['1'],['custom'])),/environment variable.*missing/);assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),source);}finally{await rm(root,{recursive:true,force:true});}
});

test('fresh ChatGPT existing selection verifies without login and fails without save',async()=>{
 const source='[provider]\n[tools]\n';const root=await fixture(source);const calls:string[]=[];
 try{
  const terminal={...io(['existing']),select:async()=>{calls.push('provider');return 'codex' as const;},radio:async(title:string,rows:{id:string;label:string}[])=>{calls.push(title);assert.deepEqual(rows.map(r=>r.label),['Use existing configuration','Reauthenticate with Codex']);return 'existing';}};
  await assert.rejects(runConfig(root,root,terminal,{verifyCodex:async()=>{calls.push('status');throw Error('missing');},codex:async()=>{throw Error('Must not login');}}),/Reauthenticate with Codex.*Nothing was saved/);
  assert.deepEqual(calls,['provider','ChatGPT configuration','status']);assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),source);
 }finally{await rm(root,{recursive:true,force:true});}
});
