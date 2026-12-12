import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {JSDOM} from 'jsdom';
import fs from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
const product=process.env.AUGMENT_TEST_PRODUCT??resolve(import.meta.dirname,'../..');
const load=(path:string)=>import(pathToFileURL(join(product,path)).href);
const {RememberStore}=await load('mods/remember/store.ts');
const {initializeData}=await load('app/paths.ts'),{parseConfig}=await load('app/config.ts'),{startWebUI}=await load('app/webui/server.ts');
const assets=pathToFileURL(join(product,'app/webui/assets/'));
const wait=()=>new Promise(r=>setTimeout(r,30));
async function ui(){
 const base={title:'One',created:'2026-01-01',updated:'2026-01-01',busy:false,error:null,completed:0,history:[] as any[],activity:[]};
 const sessions=[{...base,id:'one'},{...base,id:'two'},{...base,id:'three'}];
 const dom=new JSDOM(await readFile(new URL('index.html',assets),'utf8'),{url:'http://localhost:9007',runScripts:'outside-only',pretendToBeVisual:true});const w=dom.window,d=w.document;
 w.matchMedia=()=>({matches:false}) as any;w.setInterval=((fn:any)=>{(w as any).tick=fn;return 0;}) as any;
 Object.defineProperty(d.querySelector('.layout'),'clientWidth',{value:1200});Object.defineProperty(d.querySelector('#sessions-panel'),'offsetWidth',{value:264});
 w.fetch=(async(path:any)=>({status:200,ok:true,json:async()=>String(path).startsWith('/api/sessions?')?{sessions:[]}:String(path)==='/api/sessions'?{sessions}:String(path).endsWith('/draft')?{text:'',revision:0}:String(path)==='/api/presentation'?{name:'Augment',accent:'#169CAC'}:sessions.find(s=>String(path).endsWith('/'+s.id))})) as any;
 for(const script of d.querySelectorAll('script[src]'))w.eval(await readFile(new URL(script.getAttribute('src')!.split('/').at(-1)!,assets),'utf8'));
 await wait();return {sessions,dom,w,d,tick:async()=>{await (w as any).tick();await wait();}};
}
test('global activity follows every busy conversation; busy rows remain distinct from unread completion',async()=>{
 const f=await ui();try{const [a,b,c]=f.sessions;b.busy=true;c.busy=true;await f.tick();assert.ok(f.d.body.classList.contains('working'),'unselected operations must light pendant');assert.equal(f.d.querySelectorAll('#sessions .busy').length,2);assert.equal(f.d.querySelector('#sessions .selected')?.getAttribute('data-session-id'),a.id);
 b.busy=false;b.completed++;await f.tick();assert.ok(f.d.body.classList.contains('working'));assert.ok(f.d.querySelector('[data-session-id=two]')?.classList.contains('unseen'));assert.ok(!f.d.querySelector('[data-session-id=two]')?.classList.contains('busy'));c.busy=false;await f.tick();assert.ok(!f.d.body.classList.contains('working'));
 const search=f.d.getElementById('session-search') as HTMLInputElement;
 search.value='no results';await f.tick();assert.equal(f.d.querySelectorAll('#sessions button').length,0);
 search.value='';await f.tick();assert.ok(f.d.querySelector('[data-session-id=two].unseen'),'filtering is not reading');
 (f.d.querySelector('[data-session-id=two]') as HTMLElement).click();await f.tick();assert.equal(f.d.querySelectorAll('#sessions .unseen').length,0);
 }finally{f.dom.window.close();}
});
test('short message time uses only valid recorded timestamps and accessible full local date',async()=>{
 const f=await ui();try{const at=new Date().toISOString();f.sessions[0].history=[{role:'user',content:'old'},{role:'assistant',content:'now',recordedAt:at},{role:'user',content:'invalid',recordedAt:'not a time'}];await f.tick();const times=f.d.querySelectorAll<HTMLTimeElement>('#messages time');assert.equal(times.length,1);assert.equal(times[0].dateTime,at);assert.equal(times[0].textContent,new Date(at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));assert.equal(times[0].title,new Date(at).toLocaleString());assert.equal(times[0].getAttribute('aria-label'),times[0].title);assert.ok(times[0].closest('.message-label'));
 }finally{f.dom.window.close();}
});
test('native accepted user and produced assistant times persist without changing transcript/provider entries or backfilling history',async()=>{
 const root=product,dataRoot=await mkdtemp(join(tmpdir(),'webui-presence-'));let server:any;let release!:()=>void;const barrier=new Promise<void>(r=>release=r);let produced=0,seen:any;
 try{await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/augment.toml'),'webui = true\n[onboarding]\nfirst_run = false\n[tools]\nclock=false\na2a=false\ncortex=false\n');await writeFile(join(dataRoot,'config/webui.toml'),'bind = "127.0.0.1"\n');
 const config=parseConfig({webui:true,onboarding:{first_run:false},tools:{clock:false,a2a:false,cortex:false,}});
 const start=async()=>{server=await startWebUI({root,dataRoot,config,port:0,providerFactory:()=>({async next(input: import("../../app/types.ts").ProviderInput){seen=input.history;await barrier;produced=Date.now();return {kind:'reply',message:'native reply'};}})});const password=(await readFile(join(dataRoot,'config/webui-auth/initial-password'),'utf8')).trim();const login=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});return login.headers.get('set-cookie')!.split(';')[0];};let cookie=await start();
 const api=async(path:string,body?:unknown)=>{const r=await fetch(server.url+path,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:server.url,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.ok(r.ok);return r.json();};
 const a=await api('/api/sessions',{title:'Native times'});const store=new RememberStore(dataRoot);const old=[{role:'user',content:'older input'},{role:'assistant',content:'older reply'}];await store.save(a.id,old as any);const accepted=Date.now();await api('/api/sessions/'+a.id+'/turn',{message:'new input'});const admitted=await api('/api/sessions/'+a.id);assert.ok(admitted.history.at(-1).recordedAt,'admission must be durably timed before provider finishes');const userAt=admitted.history.at(-1).recordedAt;
 const metadata='/api/sessions/'+a.id+'/metadata';
 await api(metadata,{pinned:true,revision:admitted.revision??0});
 assert.equal((await api('/api/sessions')).sessions.find((s:any)=>s.id===a.id).pinned,true);
 assert.ok(Date.parse(userAt)>=accepted&&Date.parse(userAt)<=Date.now());await wait();release();let done:any;for(let i=0;i<200;i++){done=await api('/api/sessions/'+a.id);if(!done.busy)break;await wait();}assert.equal(done.busy,false);assert.equal(done.history[0].recordedAt,undefined);assert.equal(done.history[1].recordedAt,undefined);assert.equal(done.history[2].recordedAt,userAt);assert.ok(Date.parse(done.history[3].recordedAt)>=produced);assert.ok(Date.parse(done.history[3].recordedAt)<=Date.now());
 const raw=await store.load(a.id);assert.ok(raw.every((e:any)=>e.recordedAt===undefined));assert.ok(seen.every((e:any)=>e.recordedAt===undefined));assert.deepEqual(raw.slice(0,2),old);await server.close();cookie=await start();const retained=await api('/api/sessions/'+a.id);assert.deepEqual(retained.history,done.history);
 assert.equal(retained.pinned,true);
 assert.ok(retained.samples.at(-1).characters>0);
 assert.ok(retained.samples.at(-1).compactAt>0);
 assert.deepEqual(retained.samples,done.samples);
 await api(metadata,{revision:retained.revision,archived:true});
 assert.equal((await api('/api/sessions/'+a.id)).pinned,false);
 // External history replacement must never misattribute a timestamp to a new record.
 raw[2].content='replaced';const db=new DatabaseSync(join(dataRoot,'memory/mainmemory.db'));db.prepare('UPDATE messages SET content=? WHERE scope=? AND id=?').run('replaced','local-owner',raw[2].memoryId!);db.close();assert.equal((await api('/api/sessions/'+a.id)).history[2].recordedAt,undefined);
 }finally{release?.();await server?.close();await rm(dataRoot,{recursive:true,force:true});}
});
test('failed final metadata persistence never presents an undurable reply timestamp',async()=>{
 const root=product,dataRoot=await mkdtemp(join(tmpdir(),'webui-presence-save-'));let server:any;const original=fs.writeFile;let failed=false;
 try{await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/augment.toml'),'webui = true\n[onboarding]\nfirst_run = false\n[tools]\nclock=false\na2a=false\ncortex=false\n');await writeFile(join(dataRoot,'config/webui.toml'),'bind = "127.0.0.1"\n');
 server=await startWebUI({root,dataRoot,port:0,config:parseConfig({webui:true,onboarding:{first_run:false},tools:{clock:false,a2a:false,cortex:false,}}),providerFactory:()=>({async next(){return {kind:'reply',message:'unsaved time'};}})});
 const password=(await readFile(server.passwordFile,'utf8')).trim();const login=await fetch(server.url+'/api/login',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:JSON.stringify({password})});const cookie=login.headers.get('set-cookie')!.split(';')[0];
 const api=async(path:string,body?:unknown)=>{const response=await fetch(server.url+path,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:server.url,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});assert.ok(response.ok);return response.json();};const a=await api('/api/sessions',{title:'Save failure'});
 fs.writeFile=(async(...args:any[])=>{if(String(args[0]).endsWith(a.id+'.json.tmp')&&String(args[1]).includes('"completed":1')){failed=true;throw Object.assign(Error('fixture EIO'),{code:'EIO'});}return (original as any)(...args);}) as any;syncBuiltinESMExports();
 await api('/api/sessions/'+a.id+'/turn',{message:'accepted input'});let done:any;for(let i=0;i<200;i++){done=await api('/api/sessions/'+a.id);if(!done.busy)break;await wait();}assert.ok(failed);assert.match(done.error,/metadata save failed/);assert.ok(done.history[0].recordedAt);assert.equal(done.history[1].recordedAt,undefined,'unpersisted assistant time must not be advertised');
 }finally{fs.writeFile=original;syncBuiltinESMExports();await server?.close();await rm(dataRoot,{recursive:true,force:true});}
});
