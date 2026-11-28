import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:http';
import {spawnSync} from 'node:child_process';
import {runConfig,configureCodex,configureService,type ConfigIO} from '../../app/config-command.ts';
import {ConfigCancelled} from '../../app/config-terminal.ts';
import {findCodex} from '../../app/providers/codex-path.ts';
import {loadConfig} from '../../app/config.ts';
import {readCodexModels} from '../../app/providers/codex-models.ts';

async function fixture(){const root=await mkdtemp(join(tmpdir(),'augment-config-'));await mkdir(join(root,'config'));await mkdir(join(root,'app'));await writeFile(join(root,'config/augment.toml'),'# retained\nwebui = false\n[provider]\n\n[tools]\n');return root;}
test('Codex catalog pagination uses model request ID, filters hidden, rejects cycles',async()=>{
 const calls:any[]=[];
 const rows=await readCodexModels(async(method,params:any)=>{calls.push({method,params});return params.cursor?{data:[{model:'exact/two',isDefault:true}],nextCursor:null}:{data:[{id:'picker-id',model:'exact/one'},{model:'hidden',hidden:true}],nextCursor:'next'};});
 assert.deepEqual(rows,[{model:'exact/one',isDefault:false},{model:'exact/two',isDefault:true}]);assert.equal(calls[1].params.cursor,'next');assert.equal(calls[0].method,'model/list');
 await assert.rejects(readCodexModels(async()=>({data:[],nextCursor:'same'})),/pagination/);
});
test('Codex exact catalog selection persists, keeps absent saved ID on failure and clears explicitly',async()=>{
 const root=await fixture();const messages:string[]=[];
 try{
  await runConfig(resolve('.'),root,io('codex',['99','2','n'],messages),{codex:async()=>{},models:async()=>[{model:'catalog/one',isDefault:true},{model:'catalog/two',isDefault:false}]});
  assert.equal((await loadConfig(join(root,'config/augment.toml'))).provider.model,'catalog/two');
  await runConfig(resolve('.'),root,io('codex',['','n'],messages),{codex:async()=>{},models:async()=>{throw Error('offline');}});
  assert.equal((await loadConfig(join(root,'config/augment.toml'))).provider.model,'catalog/two');assert(messages.some(m=>m.includes('discovery unavailable')));
  const before=await readFile(join(root,'config/augment.toml'),'utf8');
  await assert.rejects(runConfig(resolve('.'),root,{...io('codex',[]),ask:async()=>{throw new ConfigCancelled();}},{codex:async()=>{},models:async()=>[]}),ConfigCancelled);
  assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),before);
  await runConfig(resolve('.'),root,io('codex',['0','n']),{codex:async()=>{},models:async()=>[]});assert.deepEqual((await loadConfig(join(root,'config/augment.toml'))).provider,{type:'codex'});
 }finally{await rm(root,{recursive:true,force:true});}
});
function io(type:'codex'|'openai-compatible',answers:string[],messages:string[]=[]):ConfigIO{return {async select(){return type;},async radio(title,rows){messages.push(title);if(title.includes('configuration'))return 'setup';if(!answers.length)throw new ConfigCancelled();let answer=answers.shift()!;while(answer==='99'||(type!=='codex'&&answer==='0'))answer=answers.shift()!;const id=type==='codex'?(answer===''?'keep':answer==='0'?'default':String(Number(answer)-1)):String(Number(answer)-1);assert(rows.some(r=>r.id===id));return id;},async ask(prompt,masked){messages.push(prompt+(masked?'[MASKED]':''));if(!answers.length)throw new Error('Unexpected prompt '+prompt);return answers.shift()!;},print(text){messages.push(text);},ports(){messages.push('PORT BOX');},async external(fn){return fn();},check(){}};}

test('custom config discovers actual authenticated catalog and saves exact ID/private key with no tool prompts',async()=>{
 const root=await fixture();const messages:string[]=[];let auth='';
 const server=createServer((req,res)=>{auth=req.headers.authorization??'';res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'exact/one:Q4'},{id:'Actual model #2'}]}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${(server.address() as any).port}/v1`;
 try{await runConfig(resolve('.'),root,io('openai-compatible',[base,'fixture-private-key','0','2','n'],messages));const config=await loadConfig(join(root,'config/augment.toml'));assert.equal(config.provider.model,'Actual model #2');assert.equal(auth,'Bearer fixture-private-key');assert.equal(await readFile(config.provider.api_key_file!,'utf8'),'fixture-private-key');assert.equal((await stat(config.provider.api_key_file!)).mode&0o777,0o600);assert(!messages.join('\n').includes('fixture-private-key'));assert(!messages.join('\n').includes('Enable '));assert.match(await readFile(join(root,'config/augment.toml'),'utf8'),/# retained/);}
 finally{await new Promise<void>(r=>server.close(()=>r()));await rm(root,{recursive:true,force:true});}
});
test('failed endpoint retry/cancel leaves provider and secrets unconfigured',async()=>{
 const root=await fixture();const before=await readFile(join(root,'config/augment.toml'),'utf8');
 try{await assert.rejects(runConfig(resolve('.'),root,io('openai-compatible',['http://127.0.0.1:1/v1','not-saved','c'])),ConfigCancelled);assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),before);await assert.rejects(readFile(join(root,'config/custom-api.key')),/ENOENT/);}
 finally{await rm(root,{recursive:true,force:true});}
});
test('Codex choice simulation logs in before saving; no invented model; injected service default Yes',async()=>{
 const root=await fixture();let login=false,service=false;
 try{await runConfig(resolve('.'),root,io('codex',['','']),{models:async()=>[],codex:async()=>{login=true;assert.deepEqual((await loadConfig(join(root,'config/augment.toml'))).provider,{});},service:async()=>{service=true;assert.equal((await loadConfig(join(root,'config/augment.toml'))).provider.type,'codex');}});assert(login&&service);assert.deepEqual((await loadConfig(join(root,'config/augment.toml'))).provider,{type:'codex'});}
 finally{await rm(root,{recursive:true,force:true});}
});
test('Codex install and built-in login process seam simulation is pinned/private, never global',async()=>{
 const root=await fixture();let finds=0;const calls:string[][]=[];
 const npm=join(root,'npm');await writeFile(npm,'#!/bin/sh\n[ \"$1\" = install ] || exit 3\nprintf \"SIMULATED Codex private install\\n\"\n',{mode:0o700});
 const fake=join(root,'fake-codex');await writeFile(fake,'#!/bin/sh\necho "codex-cli 0.170.0"\n',{mode:0o700});
 await writeFile(join(root,'app/package.json'),JSON.stringify({dependencies:{'@openai/codex':'0.170.0'}}));
 try{await configureCodex(root,root,io('codex',[]),{find:()=>{if(finds++===0)throw new Error('missing fixture');return fake;},execute:async(exe,args)=>{calls.push([exe,...args]);const result=spawnSync(exe==='npm'?npm:exe,args,{encoding:'utf8'});assert.equal(result.status,0,result.stderr);},verify:async exe=>assert.equal(exe,fake)});assert.deepEqual(calls[0],['npm','install','--prefix',join(root,'app/runtime/codex'),'--no-audit','--no-fund','@openai/codex@0.170.0']);assert.deepEqual(calls[1],[fake,'-c','forced_login_method="chatgpt"','login','--device-auth']);}
 finally{await rm(root,{recursive:true,force:true});}
});
test('private Augment Codex runtime is rediscovered without PATH/global/Hermes changes',async()=>{
 const root=await fixture();const modules=join(root,'app/runtime/codex/node_modules');
 const codex=join(modules,'@openai/codex'),native=join(modules,'@openai/codex-fixture');
 const bin=join(native,'vendor/fixture/bin/codex');
 try{await mkdir(codex,{recursive:true});await mkdir(join(native,'vendor/fixture/bin'),{recursive:true});
 await writeFile(join(codex,'package.json'),JSON.stringify({optionalDependencies:{'@openai/codex-fixture':'0.170.0'}}));
 await writeFile(join(native,'package.json'),JSON.stringify({os:[process.platform],cpu:[process.arch]}));await writeFile(bin,'#!/bin/sh\necho codex-cli 0.170.0\n',{mode:0o700});
 assert.equal(findCodex({env:{PATH:'',AUGMENT_DATA_DIR:root}}),bin);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('commissioned A2A service uses real serve mode, native unit parser and injection only',async()=>{
 const {serviceUnit,installService}=await import('../../app/install-service.ts');
 const root=await fixture(),target=join(root,'xdg/systemd/user/augment.service');let loaded=false;const calls:string[][]=[];
 const run=async(exe:string,args:string[])=>{calls.push([exe,...args]);if(args.includes('daemon-reload'))loaded=true;
  if(exe==='systemd-analyze'&&args.includes('unit-paths'))return {stdout:join(root,'xdg/systemd/user')+'\n',status:0};
  if(args.includes('show'))return {stdout:`LoadState=${loaded?'loaded':'not-found'}\nFragmentPath=${loaded?target:''}\nTransient=no\nUnitFileState=\n`,status:0};
  return {stdout:args.includes('show-user')?'Linger=yes\n':'',status:0};};
 try{await installService({cli:resolve('app/cli.ts'),node:process.execPath,data:root,configHome:join(root,'xdg'),username:'fixture',mode:'serve',webui:false,run});const text=await readFile(target,'utf8');assert.match(text,/cli.ts" serve/);assert(!text.includes(' webui'));assert(calls.some(c=>c.includes('verify')));assert(calls.some(c=>c.includes('is-active')));assert.equal(text,serviceUnit(resolve('app/cli.ts'),process.execPath,root,'serve'));}
 finally{await rm(root,{recursive:true,force:true});}
});

test('optional service retry succeeds without redoing provider; cancellation after service failure preserves selection',async()=>{
 const root=await fixture();let attempts=0;
 try{
  await runConfig(resolve('.'),root,io('codex',['','','r']),{models:async()=>[],codex:async()=>{},service:async()=>{if(++attempts===1)throw new Error('Injected manager unavailable; repair user bus then retry.');}});
  assert.equal(attempts,2);assert.equal((await loadConfig(join(root,'config/augment.toml'))).provider.type,'codex');
  await assert.rejects(runConfig(resolve('.'),root,io('codex',['','','c']),{models:async()=>[],codex:async()=>{},service:async()=>{throw new Error('Injected failure');}}),ConfigCancelled);
  assert.equal((await loadConfig(join(root,'config/augment.toml'))).provider.type,'codex');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('optional service failure and explicit no-service finish preserve configured provider',async()=>{
 const root=await fixture();const messages:string[]=[];
 try{await runConfig(resolve('.'),root,io('codex',['','','n'],messages),{models:async()=>[],codex:async()=>{},service:async()=>{throw new Error('Fixture service unavailable');}});assert(messages.includes('No service was configured.'));assert.equal((await loadConfig(join(root,'config/augment.toml'))).provider.type,'codex');}
 finally{await rm(root,{recursive:true,force:true});}
});
