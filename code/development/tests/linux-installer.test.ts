import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {runSetup} from '../../app/setup.ts';
import {initializeData} from '../../app/paths.ts';
import {parse} from 'smol-toml';
import {spawnSync} from 'node:child_process';

test('actual in-place installer preserves modified tool defaults without marker or history',()=>{
 const result=spawnSync('python3',[resolve('development/tests/linux-inplace-fixture.py')],{encoding:'utf8',timeout:60000});
 assert.equal(result.status,0,result.stdout+result.stderr);
});
test('actual in-place installer applies new defaults to genuinely stock configs',()=>{
 const result=spawnSync('python3',[resolve('development/tests/linux-inplace-fixture.py'),'stock'],{encoding:'utf8',timeout:60000});
 assert.equal(result.status,0,result.stdout+result.stderr);
});
test('source-owned installer stock hashes match all shipped TOML defaults',async()=>{
 const {createHash}=await import('node:crypto');const {readdir}=await import('node:fs/promises');
 const stock=JSON.parse(await readFile('app/installer-defaults.json','utf8'));
 assert.deepEqual(Object.keys(stock).sort(),(await readdir('config')).filter(n=>n.endsWith('.toml')).sort());
 for(const [name,hash] of Object.entries(stock))assert.equal(createHash('sha256').update(await readFile(join('config',name))).digest('hex'),hash,name);
});

test('installer setup offers Subscription first, API key, Local (or LAN) Model and owner defaults',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-install-test-'));
 try{
  await initializeData(resolve('.'),root);
  const questions:string[]=[],output:string[]=[];
  const saved=await runSetup(join(root,'config/augment.toml'),async q=>{questions.push(q);return q.startsWith('Save')?'yes':'';},s=>output.push(s),{installer:true,fresh:true});
  assert.equal(saved,true);
  assert.match(questions[0],/Subscription.*API key.*Local \(or LAN\) Model/);
  assert.match(output.join('\n'),/Codex.*dependency/);
  for(const name of ['dream','clock','web_read','web_search','update_memory','update_soul','run_command','search_history']) assert.equal(parse(await readFile(join(root,`config/${name}.toml`),'utf8')).enabled,true,name);
  for(const name of ['cortex','a2a']) assert.equal(parse(await readFile(join(root,`config/${name}.toml`),'utf8')).enabled,false,name);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('installer API-key choice requires a variable name, never silently saves unauthenticated HTTP',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-install-test-'));
 try{
  await initializeData(resolve('.'),root);
  const file=join(root,'config/augment.toml'),before=await readFile(file,'utf8');
  await assert.rejects(runSetup(file,async q=>q.startsWith('Connection')?'2':q.startsWith('Model ID')?'model':q.startsWith('Base URL')?'https://example.invalid/v1':q.startsWith('API key')?'-':q.startsWith('Save')?'yes':'',()=>{},{installer:true,fresh:true}),/API key choice requires an environment variable name/);
  assert.equal(await readFile(file,'utf8'),before);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('installer Local choice configures explicit HTTP endpoint with no secret and permits deselecting web',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-install-test-'));
 try{
  await initializeData(resolve('.'),root);
  await runSetup(join(root,'config/augment.toml'),async q=>q.startsWith('Connection')?'3':q.startsWith('Model ID')?'offline-model':q.startsWith('Base URL')?'http://127.0.0.1:11434/v1':q.startsWith('Enable web_')?'no':q.startsWith('Save')?'yes':'',()=>{},{installer:true,fresh:true});
  const config=parse(await readFile(join(root,'config/augment.toml'),'utf8'));
  assert.equal((config.provider as any).type,'openai-compatible');
  assert.equal((config.provider as any).api_key_env,undefined);
  assert.equal(parse(await readFile(join(root,'config/web_read.toml'),'utf8')).enabled,false);
 }finally{await rm(root,{recursive:true,force:true});}
});
