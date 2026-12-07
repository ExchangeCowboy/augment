import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
const product=process.env.AUGMENT_TEST_PRODUCT??resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {initializeData}=await load('app/paths.ts');
const {Tools}=await load('app/tools.ts'),{Skills}=await load('app/skills.ts');
const {RememberStore}=await load('mods/remember/store.ts');
const {Onboarding}=await load('app/onboarding.ts');
const {parseConfig}=await load('app/config.ts');
const {parse:parseToml,stringify}=await import('smol-toml');
const parse=(text:string)=>JSON.parse(JSON.stringify(parseToml(text)));
async function fixture(fn:(root:string,tools:any)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'build-2-contract-'));try{
 await initializeData(product,root);
 await writeFile(join(root,'config/mods.toml'),'[mods]\nclock=true\nremember=true\ndream=true\nupdate-user=true\nrun-command=true\n');
 const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});for(const name of ['clock-use','remember-use','augment-core-profiler','update-user-use']){const loaded=await tools.execute('load-skill',{name});assert.equal(loaded.ok,true,loaded.error);}await fn(root,tools);
 }finally{await rm(root,{recursive:true,force:true});}}
const zone={zip:'01001',timezone:'America/New_York',confirmed:true};
test('Clock owns only validated config timezone; ordinary user rewrite and setup preserve it',()=>fixture(async(root,t)=>{
 const file=join(root,'config/augment.toml');
 await writeFile(file,'webui = false\n [ "provider" ]\n [ "access" ]\n "level" = 3\n [ "onboarding" ]\n "first_run" = false\n [ "terminal" ]\n accent = "#169CAC"\n');
 const original=parse(await readFile(file,'utf8'));
 assert.throws(()=>t.checkAccess(file,true),/read-only/);
 for(const args of [{...zone,confirmed:false},{...zone,zip:1001},{...zone,timezone:'UTC-06:00'},{...zone,access:{level:5}}])assert.equal((await t.execute('clock',{action:'save_user_timezone',...args})).ok,false);
 assert.deepEqual(parse(await readFile(file,'utf8')),original);
 const save=await t.execute('clock',{action:'save_user_timezone',...zone});assert.equal(save.ok,true,JSON.stringify(save));
 const saved=parse(await readFile(file,'utf8'));assert.deepEqual(saved,{...original,user_timezone:zone});assert.deepEqual(parseConfig(saved).user_timezone,zone);
 assert.equal((await t.execute('update-user',{content:'# New owner prose\nNo timezone block.'})).ok,true);
 assert.deepEqual(parse(await readFile(file,'utf8')).user_timezone,zone);
 const sample=await t.execute('clock',{});assert.equal(sample.ok,true);assert.equal(sample.data.user.timezone,zone.timezone);assert.equal(sample.data.machine.timezone,Intl.DateTimeFormat().resolvedOptions().timeZone);
 const setup=new Onboarding(root);await setup.start();assert.match(await setup.guidance(),/01001/);
 setup.capture('```augment-onboarding\n'+JSON.stringify({soul:'# Reviewed soul',user:'# Reviewed user'})+'\n```');await setup.confirm();assert.deepEqual(parse(await readFile(file,'utf8')).user_timezone,zone);
}));
test('Clock rejects explicit exclusions and aliases; relocates only confirmed legacy block',()=>fixture(async(root,t)=>{
 const file=join(root,'config/augment.toml'),user=join(root,'identity/user.md');
 const before='# Owner\r\nKeep café.\r\n',tail='\r\nTail no newline';
 await writeFile(user,before+'<!-- augment:user-timezone:start -->\r\nZIP: 01001\r\nTimezone: America/New_York\r\nConfirmed by user: yes\r\n<!-- augment:user-timezone:end -->'+tail);
 const relocated=await t.execute('clock',{});assert.equal(relocated.ok,true,JSON.stringify(relocated));assert.equal(await readFile(user,'utf8'),before+tail);assert.deepEqual(parse(await readFile(file,'utf8')).user_timezone,zone);
 let doc=parse(await readFile(file,'utf8'));doc.access={level:3,exclude:'config/augment.toml'};await writeFile(file,stringify(doc));const excluded=await readFile(file,'utf8');assert.equal((await t.execute('clock',{action:'save_user_timezone',...zone})).ok,false);assert.equal(await readFile(file,'utf8'),excluded);
 doc.access={level:3};await writeFile(file,stringify(doc));const target=join(root,'workspace/aliased.toml');await writeFile(target,await readFile(file));await rm(file);await symlink(target,file);assert.equal((await t.execute('clock',{action:'save_user_timezone',...zone})).ok,false);
}));
test('owner-reviewed onboarding timezone saves only at confirm, independent of mods; rollback and stale zone',()=>fixture(async(root)=>{
 const file=join(root,'config/augment.toml'),setup=new Onboarding(root),original=await readFile(file,'utf8');
 await writeFile(join(root,'config/mods.toml'),'[mods]\nclock=false\nremember=false\n');
 const proposal='```augment-onboarding\n'+JSON.stringify({soul:'# Reviewed soul',user:'# Reviewed user',user_timezone:zone})+'\n```';
 await setup.start();setup.capture(proposal);assert.equal(await readFile(file,'utf8'),original);
 await assert.rejects(()=>setup.confirm(async()=>{throw Error('injected write failure');}));assert.equal(await readFile(file,'utf8'),original);
 await setup.confirm();assert.deepEqual(parse(await readFile(file,'utf8')).user_timezone,zone);
 await setup.start();setup.capture(proposal);const doc=parse(await readFile(file,'utf8'));doc.user_timezone={...zone,timezone:'America/Chicago'};await writeFile(file,stringify(doc));await assert.rejects(()=>setup.confirm(),/Timezone changed/);
}));
test('durably admitted owner input keeps its message ID across Agent handoff without duplication',()=>fixture(async(root,t)=>{
 const store=new RememberStore(root);t.sessionId='admitted-fixture';
 await store.save(t.sessionId,[{role:'user',content:'Prior input'},{role:'user',content:'Actually correct this'}]);
 const history=await store.load(t.sessionId),admitted=history.pop()!;const id=admitted.memoryId;
 const {Agent}=await load('app/agent.ts');
 const agent=new Agent({tools:t,history,personality:'Offline',provider:{next:async()=>{
  assert.equal(t.currentOwnerMessage,id);assert.equal(store.page('c-1').entries.length,2);
  return {kind:'reply',message:'Handled once'};
 }}});
 await assert.rejects(()=>agent.run('Wrong admitted input',admitted),/does not match/);
 await agent.run(admitted.content,admitted);
 const saved=await store.load(t.sessionId);assert.equal(saved.length,3);assert.equal(saved[1].memoryId,id);
 assert.equal(saved.filter((v:any)=>v.content===admitted.content).length,1);
}));
test('Dream -> search -> more(message) -> all(conversation), wrong-type API and process restart continuity',()=>fixture(async(root,t)=>{
 const store=new RememberStore(root);assert.throws(()=>store.more('old:0'),/Expected a message ID/);assert.throws(()=>store.page('old'),/Expected a conversation ID/);await store.save('harness-fixture',[{role:'user',content:'I grow apricots in winter.'}]);
 const {dreamMemory}=await load('mods/dream/tools/dream/dream.ts');
 await dreamMemory({tools:t,guidance:'Offline contract',provider:{next:async()=>({kind:'reply',message:JSON.stringify({candidates:[{text:'Grows apricots',subject:'owner',type:'statement',qualifier:'winter',sources:[{id:'m-1',quote:'I grow apricots in winter.'}]}]})})}});
 const found=await t.execute('remember',{action:'search',query:'apricots'});assert.equal(found.ok,true,JSON.stringify(found));assert.equal(found.data[0].kind,'memory');const source=found.data[0].sources[0];assert.equal(source.message_id,'m-1');assert.equal(source.conversation_id,'c-1');
 for(const [action,reference] of [['more',source.message_id],['all',source.conversation_id]]){const result=await t.execute('remember',{action,reference});assert.equal(result.ok,true,JSON.stringify(result));assert.match(JSON.stringify(result.data),/apricots/);}
 const wrong=await t.execute('remember',{action:'all',reference:source.message_id});assert.equal(wrong.ok,false);assert.match(wrong.error,/m-1 is a message ID.*conversation is c-1/);assert.throws(()=>new RememberStore(root,'other-owner').page('m-1'),/missing or inaccessible/);assert.equal((await t.execute('remember',{action:'more',reference:'c-1'})).ok,false);
 const restarted=spawnSync(process.execPath,['--input-type=module','-e',`import {RememberStore} from ${JSON.stringify(pathToFileURL(join(product,'mods/remember/store.ts')).href)};const s=new RememberStore(${JSON.stringify(root)});console.log(JSON.stringify({source:s.source('m-1'),page:s.page('c-1'),results:s.search('apricots')}));`],{encoding:'utf8'});assert.equal(restarted.status,0,restarted.stderr);const readback=JSON.parse(restarted.stdout);assert.equal(readback.source.id,'m-1');assert.equal(readback.source.session,'c-1');assert.equal(readback.results[0].sources[0].message_id,'m-1');
}));
test('persisted IDs never recycle after source or conversation deletion; stale saves stay deleted',()=>fixture(async(root)=>{
 let s=new RememberStore(root);const h=[{role:'user',content:'First original'}];await s.save('handle-1',h);const preview=s.preview('source','m-1');s.forget('source','m-1',preview.receipt);await s.save('handle-1',h);assert.deepEqual(s.search('original'),[]);
 const retained=await s.load('handle-1');retained.push({role:'user',content:'Second surviving'});await s.save('handle-1',retained);assert.equal(s.source('m-2').session,'c-1');
 const whole=s.preview('session','c-1');s.forget('session','c-1',whole.receipt);await s.save('handle-1',retained);s=new RememberStore(root);await s.save('handle-2',[{role:'user',content:'Third new conversation'}]);assert.equal(s.source('m-3').session,'c-2');assert.throws(()=>s.page('c-1'),/deleted/);assert.throws(()=>s.source('m-1'),/deleted/);assert.equal((await s.load('handle-1')).length,0);
}));
test('old database fails clearly without modifying bytes; no legacy reference acceptance',()=>fixture(async(root)=>{
 const file=join(root,'memory/mainmemory.db');await mkdir(join(root,'memory'),{recursive:true});const db=new DatabaseSync(file);db.exec('CREATE TABLE messages(id TEXT); INSERT INTO messages VALUES("legacy");'.replace('"legacy"',"'legacy'"));db.close();const before=await readFile(file);assert.throws(()=>new RememberStore(root).search('legacy'),/Incompatible mainmemory.db.*preserved/);assert.deepEqual(await readFile(file),before);
}));
