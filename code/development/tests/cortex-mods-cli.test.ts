import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, cp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ModRegistry } from '../../app/mods.ts';
import { Tools } from '../../app/tools.ts';
import { Skills } from '../../app/skills.ts';
import { parseConfig } from '../../app/config.ts';
import { runSetup } from '../../app/setup.ts';
import { initializeData } from '../../app/paths.ts';
import { startWebUI } from '../../app/webui/server.ts';

const product=resolve(import.meta.dirname,'../..');
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'augment-cortex-mod-'));
 for(const dir of ['mods','config','skills','core-tools'])await mkdir(join(root,dir));
 await cp(join(product,'mods/cortex'),join(root,'mods/cortex'),{recursive:true});
 await cp(join(product,'mods/load-skill'),join(root,'mods/load-skill'),{recursive:true});
 await cp(join(product,'app'),join(root,'app'),{recursive:true,filter:p=>!/[\\/](logs|temp|runtime)([\\/]|$)/.test(p)});
 await symlink(join(product,'node_modules'),join(root,'node_modules'),'dir');
 await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\n');
 await writeFile(join(root,'config/mods.toml'),'[mods]\ncortex=true\nload-skill=true\n');
 const registry=(readOnly=false)=>new ModRegistry(join(root,'mods'),join(root,'config'),{readOnly});
 const tools=(mods:ModRegistry,settings={})=>new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:root,toolRoot:join(root,'core-tools'),mods,settings});
 return {root,registry,tools,close:()=>rm(root,{recursive:true,force:true})};
}

test('Cortex package default, disable/restart, frozen active state and reenable preserve exact data/config',async()=>{
 const f=await fixture();try{
  await writeFile(join(f.root,'config/cortex.toml'),'enabled=true\nautomatic=true\n');
  const mods=f.registry(),tools=f.tools(mods);
  assert.equal(mods.statuses()[0].desired,true);assert.equal(tools.registry.has('cortex-read'),true);
  assert.equal(existsSync(join(product,'tools/cortex')),false);
  const config=await readFile(join(f.root,'config/cortex.toml'),'utf8');
  assert.equal((await tools.execute('load-skill',{name:'cortex-create-use'})).ok,true);
  assert.equal((await tools.execute('cortex-create',{path:'Fixture.md',content:'# Lantern\nLantern fixture value: Amber Finch.\n'})).ok,true);
  const bytes=await readFile(join(f.root,'data/cortex/Fixture.md'));
  assert.match(JSON.stringify(await tools.beforeTurnSnapshots('Lantern fixture')),/Amber Finch/);
  await mods.setEnabled('cortex',false);assert.equal(mods.statuses()[0].pendingRestart,true);
  assert.equal(tools.registry.has('cortex-read'),true);assert.equal((await tools.beforeTurnSnapshots('Lantern fixture')).length,1);
  const stopped=f.registry(),disabled=f.tools(stopped);assert.equal(stopped.statuses()[0].pendingRestart,false);
  assert.equal(disabled.registry.has('cortex-read'),false);assert.deepEqual(await disabled.beforeTurnSnapshots('Lantern fixture'),[]);
  assert.equal((await disabled.execute('cortex-read',{path:'Fixture.md'})).ok,false);
  await stopped.setEnabled('cortex',true);assert.equal(disabled.registry.has('cortex-read'),false);
  const resumed=f.tools(f.registry());assert.equal((await resumed.execute('load-skill',{name:'cortex-read-use'})).ok,true);assert.equal((await resumed.execute('cortex-read',{path:'Fixture.md'})).ok,true);
  assert.equal((await resumed.beforeTurnSnapshots('Lantern fixture')).length,1);
  assert.deepEqual(await readFile(join(f.root,'data/cortex/Fixture.md')),bytes);
  assert.equal(await readFile(join(f.root,'config/cortex.toml'),'utf8'),config);
  assert.equal(existsSync(join(f.root,'tools/cortex')),false);assert.equal(existsSync(join(f.root,'skills/cortex')),false);
 }finally{await f.close();}
});

test('metadata-only read-only discovery neither imports disabled code nor seeds config',async()=>{
 const f=await fixture();try{
  await writeFile(join(f.root,'mods/cortex/mod.ts'),'throw Error("must never import while listing");');
  await rm(join(f.root,'config/mods.toml'));const mods=f.registry(true);assert.equal(mods.statuses()[0].desired,false);assert.equal(existsSync(join(f.root,'config/mods.toml')),false);
  await writeFile(join(f.root,'config/mods.toml'),'# owner\n[mods]\ncortex=false\nretired=false\n');
  const before=await readFile(join(f.root,'config/mods.toml'),'utf8');const disabled=f.registry(true);
  assert.equal(disabled.statuses()[0].desired,false);await disabled.beforeTurn(f.tools(disabled),'Lantern');
  assert.equal(await readFile(join(f.root,'config/mods.toml'),'utf8'),before);
  await disabled.setChoices({cortex:true},{cortex:false});const current=f.registry(true);
  assert.equal(current.statuses()[0].desired,true);assert.equal(current.statuses()[0].running,true);
  await assert.rejects(disabled.setChoices({cortex:false},{cortex:false}),/changed while/);
  assert.match(await readFile(join(f.root,'config/mods.toml'),'utf8'),/retired\s*=\s*false/);
 }finally{await f.close();}
});

test('legacy main/tool disabled choices survive migration, fresh setup uses Cortex enabled and A2A unchanged',async()=>{
 const f=await fixture();try{
  assert.equal(parseConfig({tools:{cortex:false}}).tools.cortex,false);
  await writeFile(join(f.root,'config/cortex.toml'),'# saved manual choice\nenabled=false\nautomatic=false\n');
  const tools=f.tools(f.registry());assert.equal(tools.enabled('cortex'),false);assert.deepEqual(await tools.beforeTurnSnapshots('Lantern'),[]);
  assert.equal(await readFile(join(f.root,'config/cortex.toml'),'utf8'),'# saved manual choice\nenabled=false\nautomatic=false\n');
  const file=join(f.root,'config/augment.toml');await writeFile(file,'[provider]\n');
  const prompts:string[]=[];
  await runSetup(file,async q=>{prompts.push(q);return q.startsWith('Save these')?'no':'';},()=>{},{fresh:true});
  assert.ok(prompts.some(q=>q==='Enable cortex-read? (yes/no) [no]: '));
  await writeFile(join(f.root,'config/cortex.toml'),'enabled=true\nautomatic=true\n');prompts.length=0;
  await runSetup(file,async q=>{prompts.push(q);return q.startsWith('Save these')?'no':'';},()=>{},{fresh:true});
  assert.ok(prompts.some(q=>q==='Enable cortex-read? (yes/no) [yes]: '));
  assert.ok(!prompts.some(q=>q.startsWith('Enable a2a?')), 'unchosen A2A mod remains absent');
 }finally{await f.close();}
});

test('authenticated Admin and CLI batch choices agree without changing the running registry',async()=>{
 const f=await fixture();let web:Awaited<ReturnType<typeof startWebUI>>|undefined;
 try{
  await initializeData(product,f.root);await writeFile(join(f.root,'config/webui.toml'),'bind="127.0.0.1"\n');
  const mods=f.registry();
  web=await startWebUI({root:product,dataRoot:f.root,port:0,mods,config:parseConfig({webui:true,onboarding:{first_run:false},tools:{a2a:false,clock:false,}}),providerFactory:()=>{throw Error('No model calls permitted');}});
  const password=(await readFile(web.passwordFile,'utf8')).trim();
  const login=await fetch(web.url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:web.url},body:JSON.stringify({password})});assert.equal(login.status,200);
  const Cookie=login.headers.get('set-cookie')!.split(';')[0];const headers={Cookie,Origin:web.url,'Content-Type':'application/json'};
  const read=async()=>{const response=await fetch(web!.url+'/api/mods',{headers});assert.equal(response.status,200);return (await response.json()).mods.find((row:any)=>row.id==='cortex');};
  assert.equal((await read()).desired,true);
  const cli=f.registry(true);await cli.setChoices({cortex:false},{cortex:true});
  let status=await read();assert.equal(status.desired,false);assert.equal(status.running,true);assert.equal(status.pendingRestart,true);
  const posted=await fetch(web.url+'/api/mods',{method:'POST',headers,body:JSON.stringify({id:'cortex',enabled:true,revision:(await (await fetch(web.url+'/api/mods',{headers})).json()).revision})});assert.equal(posted.status,200);await posted.json();
  status=await read();assert.equal(status.desired,true);assert.equal(status.running,true);assert.equal(status.pendingRestart,false);
  assert.equal(cli.statuses()[0].desired,true);
 }finally{await web?.close();await f.close();}
});

test('nonTTY CLI is helpful and leaves absent selected root untouched',async()=>{
 const f=await fixture();try{
  const absent=join(f.root,'not-created');const child=spawnSync(process.execPath,[join(product,'app/cli.ts'),'mods'],{encoding:'utf8',env:{...process.env,AUGMENT_DATA_DIR:absent}});
  assert.equal(child.status,1,child.stdout+child.stderr);assert.match(child.stderr,/interactive terminal.*config\/mods.toml/s);assert.equal(existsSync(absent),false);
 }finally{await f.close();}
});
