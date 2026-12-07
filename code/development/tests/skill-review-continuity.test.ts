import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
const product=process.env.AUGMENT_LEARNING_PRODUCT??fileURLToPath(new URL('../..',import.meta.url));
const load=(name:string)=>import(pathToFileURL(join(product,'app',name)).href);
const {initializeData}=await load('paths.ts'),{Skills}=await load('skills.ts'),{Tools}=await load('tools.ts'),{Agent}=await load('agent.ts');
const {captureReview,pendingReviews,startReview,scheduleReviews,closeReviews,receipts,liveTurn,REVIEW_QUIET_MS}=await load('skill-learning.ts');
// Poll filesystem/SQLite progress on the real event loop while the scheduler clock is controlled.
const realTimeout=setTimeout;
const sleep=(ms:number)=>new Promise(r=>realTimeout(r,ms));
const skill=(body:string)=>'---\nname: minecraft-modpack\ndescription: Use when following the owner Minecraft modpack process\n---\n\nOwner-taught procedure (not independently executed):\n'+body+'\n';
async function fixture(work:(root:string,t:any)=>Promise<void>){const data=await mkdtemp(join(tmpdir(),'augment-continuity-'));try{await initializeData(product,data);await writeFile(join(data,'config/augment.toml'),'# Owner retained comment\nwebui=false\n[access]\nlevel=3\n[skill_learning]\nforeground=false\nbackground=true\n');await writeFile(join(data,'config/mods.toml'),'[mods]\nedit-file=true\nrun-command=false\nremember=false\nload-skill=false\n');const t=new Tools({skills:new Skills(join(data,'skills'),''),cwd:join(data,'workspace')});t.sessionId='minecraft-origin';await work(data,t);}finally{await closeReviews(data);await rm(data,{recursive:true,force:true});}}
async function until(predicate:()=>boolean,timeout=3000){const end=Date.now()+timeout;while(!predicate()){if(Date.now()>end)throw Error('Timed out');await sleep(20);}}
function options(t:any,next:(input:any)=>Promise<any>,failure:()=>void=()=>assert.fail('unexpected review failure')){return {tools:t,session:t.sessionId,history:[],factory:()=>({next}),notice:()=>{},failure};}
const empty=async()=>({kind:'reply',message:'{"changes":[]}'});

test('exact owner workflow: create at10 decisions, later correction under10, universal15s quiet update, next request receipt',clock=>fixture(async(data,t)=>{
 clock.mock.timers.enable({apis:['setTimeout']});
 assert.equal(REVIEW_QUIET_MS,15000);let decisions=0,reviews=0;const inputs:any[]=[];
 const agent=new Agent({tools:t,personality:'Offline owner fixture',provider:{async next(input:any){decisions++;if(decisions<10)return {kind:'tool',tool:'not-a-real-tool',arguments:{}};if(decisions===10)return {kind:'reply',message:'Understood the owner modpack process.'};if(decisions===12){assert.match(JSON.stringify(input.history),/Updated.*|Preserve config folders/);assert.match(JSON.stringify(input.history),/skill_change_receipts/);}return {kind:'reply',message:'Understood the later correction.'};}},reviewFactory:()=>({async next(input:any){reviews++;inputs.push(input);const evidence=JSON.parse(input.history[0].content);const correction=JSON.stringify(evidence.transcript).includes('Preserve config folders');if(reviews===1)assert.ok(!correction);else {assert.ok(correction);assert.ok(evidence.ownerSkills.some((s:any)=>s.name==='minecraft-modpack'));}assert.match(input.instructions,/Owner-taught processes/);return {kind:'reply',message:JSON.stringify({changes:[{name:'minecraft-modpack',content:skill('Choose mods, assemble server and client, then test startup.'+(correction?' Preserve config folders during updates.':''))}]})};}})});
 await agent.run('My Minecraft modpack process: choose mods; assemble client and server; test startup.');assert.equal(decisions,10);assert.equal(reviews,0);t.frontendDelivery('terminal','completed');clock.mock.timers.tick(0);await until(()=>receipts(data,t.sessionId).length===1);assert.equal(receipts(data,t.sessionId)[0].action,'Created');await until(()=>!pendingReviews(data).length);
 await agent.run('Important procedural correction: Preserve config folders during updates.');t.frontendDelivery('terminal','completed');assert.equal(decisions,11);clock.mock.timers.tick(REVIEW_QUIET_MS-1);assert.equal(reviews,1);clock.mock.timers.tick(1);await until(()=>receipts(data,t.sessionId).length===2);assert.equal(reviews,2);assert.equal(receipts(data,t.sessionId)[1].action,'Updated');assert.match(await readFile(join(t.skills.root,'minecraft-modpack/SKILL.md'),'utf8'),/Preserve config folders/);
 await agent.run('What changed?');assert.equal(inputs.length,2);assert.equal(pendingReviews(data).includes(t.sessionId),true); // final new question is new evidence, never retroactively covered
}));

test('close before quiet then new launch resumes originating conversation without service or new owner turn',clock=>fixture(async(data,t)=>{
 clock.mock.timers.enable({apis:['setTimeout']});
 let calls=0;const old=new Agent({tools:t,personality:'Fixture',provider:{next:async()=>({kind:'reply',message:'Acknowledged'})},reviewFactory:()=>({next:async()=>{calls++;return empty();}})});await old.run('Preserve config folders when updating the Minecraft modpack.');t.frontendDelivery('terminal','completed');await closeReviews(data);assert.equal(calls,0);assert.deepEqual(pendingReviews(data),['minecraft-origin']);
 const fresh=new Tools({skills:new Skills(join(data,'skills'),''),cwd:t.cwd});fresh.sessionId='new-conversation';new Agent({tools:fresh,personality:'Fixture',provider:{next:async()=>assert.fail('no owner replay')},reviewFactory:()=>({next:async(input:any)=>{calls++;assert.match(input.history[0].content,/Preserve config folders/);return {kind:'reply',message:JSON.stringify({changes:[{name:'minecraft-modpack',content:skill('Preserve config folders.')}]})};}})});
 clock.mock.timers.tick(REVIEW_QUIET_MS-1);assert.equal(calls,0);clock.mock.timers.tick(1);await until(()=>receipts(data,'minecraft-origin').length===1);assert.equal(calls,1);assert.deepEqual(receipts(data,'new-conversation'),[]);await until(()=>!pendingReviews(data).length);
}));

test('owner preemption preserves snapshot and later messages; successful watermark never covers later arrivals',()=>fixture(async(data,t)=>{
 const first={role:'user',content:'Early teaching: preserve mod configs.',memoryId:'early'};captureReview(t,[first]);let ready!:()=>void;const entered=new Promise<void>(r=>ready=r);let release!:()=>void;const held=new Promise<void>(r=>release=r);
 const job=startReview(options(t,async()=>{ready();await held;return empty();}));await entered;const leave=liveTurn(data);captureReview(t,[{role:'user',content:'Later teaching: backup config folders.',memoryId:'later'}]);release();await job.done;leave();assert.deepEqual(pendingReviews(data),[t.sessionId]);
 let added=false;await startReview(options(t,async(input:any)=>{assert.match(input.history[0].content,/Early teaching/);assert.match(input.history[0].content,/Later teaching/);captureReview(t,[{role:'user',content:'Even later teaching: pin versions.',memoryId:'last'}]);added=true;return empty();})).done;assert.ok(added);assert.deepEqual(pendingReviews(data),[t.sessionId]);
 await startReview(options(t,async(input:any)=>{assert.match(JSON.stringify(JSON.parse(input.history[0].content).transcript),/pin versions/);return empty();})).done;assert.deepEqual(pendingReviews(data),[]);
}));

test('valid empty snapshot completes once; malformed and failed results preserve pending without idle retries',()=>fixture(async(data,t)=>{
 captureReview(t,[{role:'user',content:'No reusable instruction.',memoryId:'one'}]);let failed=0,calls=0;
 for(const next of [async()=>({kind:'reply',message:'invalid'}),async()=>{throw Error('offline failure');}]){await startReview(options(t,next,()=>failed++)).done;assert.deepEqual(pendingReviews(data),[t.sessionId]);}assert.equal(failed,2);
 await startReview(options(t,async()=>{calls++;return empty();})).done;assert.deepEqual(pendingReviews(data),[]);scheduleReviews(options(t,async()=>{calls++;return empty();}),true);await sleep(60);assert.equal(calls,1);
 captureReview(t,[{role:'user',content:'Another snapshot.',memoryId:'two'}]);scheduleReviews(options(t,async()=>{calls++;throw Error('offline failure');},()=>failed++),true);await sleep(100);assert.equal(calls,2);await sleep(100);assert.equal(calls,2);assert.deepEqual(pendingReviews(data),[t.sessionId]);
}));

test('crash/replay of durable proposal after publication does not duplicate save or receipt',()=>fixture(async(data,t)=>{
 const {publishSkill}=await load('skill-learning.ts');captureReview(t,[{role:'user',content:'Owner process.',memoryId:'one'}]);const content=skill('Preserve the configs.');await publishSkill(t,t.sessionId,'minecraft-modpack',undefined,content,new AbortController().signal);const id=receipts(data,t.sessionId)[0].id;
 const db=new DatabaseSync(join(data,'memory/skill-learning.db'));const watermark=(db.prepare('SELECT MAX(seq) AS n FROM evidence').get() as any).n;db.prepare('UPDATE coverage SET plan=? WHERE session=?').run(JSON.stringify({watermark,iterations:0,changes:[{name:'minecraft-modpack',content}]}),t.sessionId);db.close();await closeReviews(data);
 await startReview(options(t,async()=>assert.fail('durable validated plan must not reinfer'))).done;assert.deepEqual(pendingReviews(data),[]);assert.equal(receipts(data,t.sessionId).length,1);assert.equal(receipts(data,t.sessionId)[0].id,id);
}));

test('oldest-first bounded transcript drains all evidence, including beginning and tail of oversized entries',()=>fixture(async(data,t)=>{
 const source=Array.from({length:110},(_,i)=>({role:'user',content:`instruction-${i}: `+'x'.repeat(800),memoryId:'m'+i}));source.unshift({role:'user',content:'EARLY-INSTRUCTION '+'a'.repeat(30000)+' TAIL-INSTRUCTION',memoryId:'oversized'});captureReview(t,source);captureReview(t,source);
 let transcript='',passes=0;while(pendingReviews(data).length){assert.ok(passes++<20);await startReview(options(t,async(input:any)=>{const snapshot=JSON.parse(input.history[0].content);const size=snapshot.transcript.reduce((n:number,e:any)=>n+e.content.length,0);assert.ok(size<=24000);transcript+=snapshot.transcript.map((e:any)=>e.content).join('\n');return empty();})).done;}
 assert.ok(passes>4);assert.match(transcript,/EARLY-INSTRUCTION/);assert.match(transcript,/TAIL-INSTRUCTION/);for(let i=0;i<110;i++)assert.ok(transcript.includes(`instruction-${i}:`));
}));

test('close invalidates an in-flight multi-conversation drain, not only its current reviewer',()=>fixture(async(data,t)=>{
 captureReview(t,[{role:'user',content:'First pending owner procedure.',memoryId:'first'}]);captureReview(t,[{role:'user',content:'Second pending owner procedure.',memoryId:'second'}],'second-origin');let calls=0;let entered!:()=>void;const ready=new Promise<void>(r=>entered=r);scheduleReviews(options(t,async()=>{calls++;entered();return new Promise(()=>{});}),true);await ready;await closeReviews(data);await sleep(100);assert.equal(calls,1);assert.equal(pendingReviews(data).length,2);
}));

test('stale saved proposal cannot overwrite newer owner edit and retains coverage for reconsideration',()=>fixture(async(data,t)=>{
 const {publishSkill}=await load('skill-learning.ts');const original=skill('Original steps.'),newer=skill('Newer owner correction.');await publishSkill(t,t.sessionId,'minecraft-modpack',undefined,original,new AbortController().signal);captureReview(t,[{role:'user',content:'Owner correction.',memoryId:'stale'}]);const db=new DatabaseSync(join(data,'memory/skill-learning.db'));const watermark=(db.prepare('SELECT MAX(seq) AS n FROM evidence').get() as any).n;db.prepare('UPDATE coverage SET plan=? WHERE session=?').run(JSON.stringify({watermark,iterations:0,changes:[{name:'minecraft-modpack',before:original,content:skill('Stale change.') }]}),t.sessionId);db.close();await writeFile(join(t.skills.root,'minecraft-modpack/SKILL.md'),newer);let failures=0;await startReview(options(t,async()=>assert.fail('saved proposal must not reinfer'),()=>{failures++;})).done;assert.equal(failures,1);assert.equal(await readFile(join(t.skills.root,'minecraft-modpack/SKILL.md'),'utf8'),newer);assert.deepEqual(pendingReviews(data),[t.sessionId]);await startReview(options(t,empty)).done;assert.deepEqual(pendingReviews(data),[]);
}));

test('SIGKILL during real child reviewer retains evidence, releases root lease and permits next-launch drain',()=>fixture(async(data,t)=>{
 const script=`const load=n=>import(${JSON.stringify(pathToFileURL(join(product,'app/')).href)}+n);const {Tools}=await load('tools.ts'),{Skills}=await load('skills.ts'),{captureReview,startReview}=await load('skill-learning.ts');const t=new Tools({skills:new Skills(${JSON.stringify(join(data,'skills'))},''),cwd:${JSON.stringify(t.cwd)}});t.sessionId='minecraft-origin';captureReview(t,[{role:'user',content:'Crash-surviving instruction: preserve config folders.',memoryId:'crash'}]);setInterval(()=>{},1000);startReview({tools:t,session:t.sessionId,history:[],factory:()=>({next:async()=>{console.log('REVIEW-ENTERED');return new Promise(()=>{});}}),notice:()=>{},failure:()=>{}});`;
 const child=spawn(process.execPath,['--input-type=module','-e',script],{env:process.env,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);try{await until(()=>stdout.includes('REVIEW-ENTERED'));assert.deepEqual(pendingReviews(data),[t.sessionId]);await startReview(options(t,async()=>assert.fail('root-wide lease must exclude concurrent reviewer'))).done;child.kill('SIGKILL');await new Promise<void>(r=>child.once('exit',()=>r()));await startReview(options(t,async(input:any)=>{assert.match(input.history[0].content,/Crash-surviving instruction/);return empty();})).done;assert.deepEqual(pendingReviews(data),[]);}finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');}assert.ok(!stderr.includes('Error'));
}));

test('queued work remains pending when background disabled or authoring scope/mods revoked',()=>fixture(async(data,t)=>{
 captureReview(t,[{role:'user',content:'Keep this teaching.',memoryId:'one'}]);let calls=0;const opts=options(t,async()=>{calls++;return empty();});
 await writeFile(join(data,'config/augment.toml'),'[skill_learning]\nforeground=true\nbackground=false\n');await startReview(opts).done;
 await writeFile(join(data,'config/augment.toml'),'[access]\nlevel=1\n');await startReview(opts).done;
 await writeFile(join(data,'config/augment.toml'),'[access]\nlevel=3\n');await writeFile(join(data,'config/mods.toml'),'[mods]\nedit-file=false\nrun-command=false\nload-skill=false\nremember=false\n');const disabled=new Tools({skills:new Skills(join(data,'skills'),''),cwd:t.cwd});await startReview({...opts,tools:disabled}).done;assert.equal(calls,0);assert.deepEqual(pendingReviews(data),[t.sessionId]);
}));


test('quiet clock resets on owner activity, fires exactly once at deadline, and close cancels pending work',clock=>fixture(async(data,t)=>{
 clock.mock.timers.enable({apis:['setTimeout']});let calls=0;
 const opts=options(t,async()=>{calls++;return empty();});
 captureReview(t,[{role:'user',content:'First owner teaching.',memoryId:'clock-first'}]);scheduleReviews(opts);
 clock.mock.timers.tick(REVIEW_QUIET_MS-1);assert.equal(calls,0);
 captureReview(t,[{role:'user',content:'New owner input resets quiet.',memoryId:'clock-next'}]);scheduleReviews(opts);
 clock.mock.timers.tick(REVIEW_QUIET_MS-1);assert.equal(calls,0);clock.mock.timers.tick(1);
 await until(()=>calls===1&&!pendingReviews(data).length);clock.mock.timers.tick(REVIEW_QUIET_MS*2);assert.equal(calls,1);
 captureReview(t,[{role:'user',content:'Cancelled pending teaching.',memoryId:'clock-cancel'}]);scheduleReviews(opts);await closeReviews(data);
 clock.mock.timers.tick(REVIEW_QUIET_MS*2);assert.equal(calls,1);assert.deepEqual(pendingReviews(data),[t.sessionId]);
 let failures=0;scheduleReviews(options(t,async()=>{calls++;throw Error('offline clock fixture');},()=>failures++));
 clock.mock.timers.tick(REVIEW_QUIET_MS);await until(()=>failures===1);clock.mock.timers.tick(REVIEW_QUIET_MS*2);assert.equal(calls,2);assert.deepEqual(pendingReviews(data),[t.sessionId]);
}));
