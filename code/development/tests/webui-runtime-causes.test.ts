import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {safeDiagnosticError} from '../../app/diagnostics.ts';
import {ProviderFailure} from '../../app/providers/failure.ts';
const root=resolve(import.meta.dirname,'../..');
test('native runtime records cause-only startup, saved-input drift and Apply transitions without payloads',async()=>{
 const data=await mkdtemp(join(tmpdir(),'runtime-causes-'));let web:any;
 try{
  await initializeData(root,data);const main=join(data,'config/augment.toml');
  await writeFile(main,'webui=true\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:1"\nmodel="offline"\n[skill_learning]\nforeground=false\nbackground=false\n');
  await writeFile(join(data,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
  web=await startWebUI({root,dataRoot:data,config:await loadConfig(main),port:0});
  const get=async(path='/api/runtime')=>(await fetch(web.url+path)).json() as Promise<any>;
  assert.deepEqual((await get()).pendingReasons,[]);
  const before=await readFile(main,'utf8');await writeFile(main,before.replace('model="offline"','model="PRIVATE_PAYLOAD"'));
  assert.deepEqual((await get()).pendingReasons,['main_settings_changed']);
  await writeFile(main,before);assert.equal((await get()).state,'ready');
  const clock=join(data,'config/clock.toml'),clockBefore=await readFile(clock,'utf8');await writeFile(clock,clockBefore+'\n# synthetic drift\n');assert.deepEqual((await get()).pendingReasons,['tool_settings_changed']);
  await writeFile(clock,clockBefore);
  const mods=join(data,'config/mods.toml'),modsBefore=await readFile(mods,'utf8');await writeFile(mods,modsBefore.replace('clock = true','clock = false'));assert.deepEqual((await get()).pendingReasons,['mod_choices_changed']);await writeFile(mods,modsBefore);
  await writeFile(main,before+'\n[PRIVATE_PAYLOAD\n');assert.deepEqual((await get()).pendingReasons,['invalid_saved_settings']);await writeFile(main,before);
  const saved=await get('/api/settings');saved.values.agentName='Synthetic apply';const apply=await fetch(web.url+'/api/settings',{method:'POST',headers:{Origin:web.url,'Content-Type':'application/json'},body:JSON.stringify({revisions:saved.revisions,values:saved.values})});assert.equal(apply.status,202);
  let state;for(let n=0;n<200;n++){state=await get();if(state.state==='ready')break;await new Promise(r=>setTimeout(r,5));}assert.equal(state.state,'ready');assert.deepEqual(state.pendingReasons,[]);
  const tools=new Tools({skills:new Skills(join(data,'skills'),''),cwd:join(data,'workspace')}),recorder=await tools.diagnostics();assert.ok(recorder);
  const safe=safeDiagnosticError(new ProviderFailure('response-limit',undefined,'wire'));recorder.emit({type:'provider_parse_failed',error:safe});recorder.emit({type:'provider_parse_failed',error:{...safe,limitBoundary:'PRIVATE_PAYLOAD'} as any});
  const all:any[]=[];for(const file of await readdir(join(data,'data/diagnostics/runs')))if(file.endsWith('.jsonl'))for(const line of (await readFile(join(data,'data/diagnostics/runs',file),'utf8')).trim().split('\n'))all.push(JSON.parse(line));
  const boundaries=all.filter(e=>e.type==='provider_parse_failed');assert.equal(boundaries.at(-2).error.limitBoundary,'wire');assert.equal(boundaries.at(-1).error.limitBoundary,undefined);assert.doesNotMatch(JSON.stringify(boundaries),/PRIVATE_PAYLOAD/);
  const events=all.filter(e=>e.type==='runtime_state');
  assert.ok(events.some(e=>e.reason==='startup'&&e.status==='ready'));assert.ok(events.some(e=>e.mainSettingsChanged));assert.ok(events.some(e=>e.toolSettingsChanged));assert.ok(events.some(e=>e.modChoicesChanged));assert.ok(events.some(e=>e.invalidSavedSettings));assert.ok(events.some(e=>e.reason==='apply'&&e.status==='reloading'));assert.ok(events.some(e=>e.reason==='apply'&&e.status==='ready'));assert.doesNotMatch(JSON.stringify(events),/PRIVATE_PAYLOAD|base_url|api_key|127\.0\.0\.1|augment\.toml/);
 }finally{await web?.close();await rm(data,{recursive:true,force:true});}
});
