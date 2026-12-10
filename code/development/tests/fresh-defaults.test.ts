import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {loadWebUIConfig} from '../../app/webui/config.ts';
import {ModRegistry} from '../../app/mods.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {preserveInstallation} from '../../app/installation-state.ts';
import {cp} from 'node:fs/promises';
const stock=resolve('.');
test('fresh login default reaches native WebUI without initial password while an explicit saved true survives initialization',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-fresh-login-http-'));let web:any;
 try{
  await initializeData(stock,root);
  const path=join(root,'config/webui.toml'),fresh=await readFile(path,'utf8');assert.equal((await loadWebUIConfig(join(root,'config'))).passwordRequired,false);
  await writeFile(path,fresh.replace('bind = "auto"','bind = "127.0.0.1"'));
  const {loadConfig}=await import('../../app/config.ts'),{startWebUI}=await import('../../app/webui/server.ts');
  web=await startWebUI({root:stock,dataRoot:root,config:await loadConfig(join(root,'config/augment.toml')),port:0});
  assert.equal((await fetch(web.url+'/')).status,200);assert.equal((await fetch(web.url+'/api/runtime')).status,200);await web.close();web=undefined;
  const saved=(await readFile(path,'utf8')).replace('require_password = false','require_password = true');await writeFile(path,saved);await initializeData(stock,root);assert.equal(await readFile(path,'utf8'),saved);assert.equal((await loadWebUIConfig(join(root,'config'))).passwordRequired,true);
 }finally{await web?.close();await rm(root,{recursive:true,force:true});}
});
test('existing data root missing webui.toml keeps historical login security on initialization and local upgrade',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-missing-login-')),stage=await mkdtemp(join(tmpdir(),'augment-login-stage-'));try{
  await mkdir(join(root,'config'));await mkdir(join(root,'identity'));
  await writeFile(join(root,'config/augment.toml'),'webui=true\n');
  await initializeData(stock,root);
  assert.equal((await loadWebUIConfig(join(root,'config'))).passwordRequired,true);
  await rm(join(root,'config/webui.toml'));
  await cp(join(stock,'config'),join(stage,'config'),{recursive:true});
  await preserveInstallation(root,stage);
  assert.equal((await loadWebUIConfig(join(stage,'config'))).passwordRequired,true);
 }finally{await rm(root,{recursive:true,force:true});await rm(stage,{recursive:true,force:true});}
});
test('legacy reader disable survives introduction of default-enabled bootstrap mod',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-legacy-reader-'));try{
  await mkdir(join(root,'config'));await writeFile(join(root,'config/load-skill.toml'),'enabled=false\n');
  await initializeData(stock,root);
  assert.equal(new ModRegistry(join(stock,'mods'),join(root,'config')).statuses().find(m=>m.id==='load-skill')?.running,false);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('fresh stock disables WebUI login and enables usable Load Skill without enabling other mods',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-new-defaults-'));try{
  await initializeData(stock,root);
  const config=join(root,'config');
  assert.equal((await loadWebUIConfig(config)).passwordRequired,false);
  const mods=new ModRegistry(join(stock,'mods'),config);
  assert.equal(mods.statuses().find(m=>m.id==='load-skill')?.running,true);
  assert.equal(mods.statuses().find(m=>m.id==='skill-management')?.running,false);
  const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace'),mods});
  assert.equal((await tools.execute('load-skill',{name:'clock-use'})).ok,true);
  assert.equal((await tools.execute('clock',{})).ok,true);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('update preserves implicit historic login requirement and explicit enabled/disabled choices byte for byte',async()=>{
 for(const password of [undefined,true,false])for(const reader of [true,false]){
  const root=await mkdtemp(join(tmpdir(),'augment-keep-defaults-'));try{
   await mkdir(join(root,'config'));
   const web='bind="127.0.0.1"\n'+(password===undefined?'':`require_password=${password}\n`),mod=`[mods]\nload-skill=${reader}\n`;
   await writeFile(join(root,'config/webui.toml'),web);await writeFile(join(root,'config/mods.toml'),mod);
   await initializeData(stock,root);
   assert.equal((await loadWebUIConfig(join(root,'config'))).passwordRequired,password!==false);
   assert.equal((await readFile(join(root,'config/webui.toml'),'utf8')),web);
   const mods=new ModRegistry(join(stock,'mods'),join(root,'config'));
   assert.equal(mods.statuses().find(m=>m.id==='load-skill')?.running,reader);
   assert.equal((await readFile(join(root,'config/mods.toml'),'utf8')).includes(`load-skill = ${reader}`)|| (await readFile(join(root,'config/mods.toml'),'utf8')).includes(`load-skill=${reader}`),true);
  }finally{await rm(root,{recursive:true,force:true});}
 }
});
