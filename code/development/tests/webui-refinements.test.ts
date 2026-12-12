import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { resolve } from 'node:path';
const assets=resolve(import.meta.dirname,'../../app/webui/assets');
async function ui(data:any,editing=false){
 const dom=new JSDOM(await readFile(assets+'/index.html','utf8'),{url:'http://127.0.0.1:9007'+(editing?'/?edit-layout':''),runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;(w as any).structuredClone=structuredClone;w.matchMedia=()=>({matches:false}) as any;w.setInterval=((fn:any)=>{(w as any).refreshFixture=fn;return 0;}) as any;
 // jsdom has no layout engine: supply the same available-width metrics as desktop CSS.
 Object.defineProperty(w.document.querySelector('.layout'),'clientWidth',{get:()=>w.innerWidth});
 Object.defineProperty(w.document.querySelector('#sessions-panel'),'offsetWidth',{get:()=>264});
 let settings:any;w.fetch=(async(path:any,options:any)=>({ok:true,status:200,json:async()=>String(path)==='/api/widgets'?(options?.body?(settings={...JSON.parse(options.body),revision:(settings?.revision??0)+1}):settings):String(path).startsWith('/api/backchatter')?{records:[],next:null}:String(path)==='/api/self'?{id:'Augment'}:(String(path)==='/api/sessions'||String(path).startsWith('/api/sessions?'))?{sessions:[data],work:data.work}:String(path).endsWith('/draft')?{text:'',revision:0}:String(path)==='/api/presentation'?{name:'Augment',accent:'#169CAC'}:data})) as any;(w as any).readWidgetSettings=()=>settings;
 for(const file of ['markdown.js','widgets.js','dock.js','reveal.js','private-entry.js','ui.js'])w.eval(await readFile(assets+'/'+file,'utf8'));await new Promise(r=>setTimeout(r,30));return dom;
}
const history=[{role:'user',content:'Hello'},{role:'assistant',content:JSON.stringify({kind:'tool',tool:'run-command',arguments:{command:'printf hello'}})},{role:'tool',content:JSON.stringify({name:'run-command',ok:true,data:{stdout:'hello'}})},{role:'assistant',content:'Finished.'}];
const data={id:'one',title:'First',created:'2026-01-02T03:04:05Z',updated:'2026-02-02T03:04:05Z',busy:false,error:null,history,events:[],activity:[{name:'run-command',input:'command: printf hello',output:'stdout: hello',status:'completed'}],currentTool:null};
test('background review lights working indicator, clears at completion, and never disables Send',async()=>{
 const value={...data,error:'Earlier safe failure',backgroundReview:true,work:{working:true,foregroundTurns:0,backgroundReviews:1}},dom=await ui(value);try{
  const w=dom.window,d=w.document;
  assert.equal(d.body.classList.contains('working'),true);assert.equal(d.getElementById('turn-status')!.textContent,'Reviewing skills');assert.equal((d.getElementById('interrupt') as HTMLButtonElement).hidden,true);assert.equal((d.getElementById('send') as HTMLButtonElement).disabled,false);
  value.backgroundReview=false;value.work.working=false;value.work.backgroundReviews=0;(w as any).refreshFixture();for(let n=0;n<100&&d.getElementById('turn-status')!.textContent!=='Failed';n++)await new Promise(r=>setTimeout(r,5));assert.equal(d.body.classList.contains('working'),false);assert.equal(d.getElementById('turn-status')!.textContent,'Failed');assert.match(d.getElementById('error')!.textContent!,/Earlier safe failure/);
  value.busy=true;value.work.working=true;value.work.foregroundTurns=1;(w as any).refreshFixture();for(let n=0;n<100&&d.getElementById('turn-status')!.textContent!=='Working';n++)await new Promise(r=>setTimeout(r,5));assert.equal(d.body.classList.contains('working'),true);assert.equal(d.getElementById('turn-status')!.textContent,'Working');assert.equal((d.getElementById('interrupt') as HTMLButtonElement).hidden,false);assert.equal((d.getElementById('send') as HTMLButtonElement).hidden,false);assert.equal((d.getElementById('send') as HTMLButtonElement).disabled,false);assert.equal((d.getElementById('message') as HTMLTextAreaElement).disabled,false);
 }finally{dom.window.close();}
});
test('browser renders title-only rows, original timestamp, pendant toggle and no transcript tools',async()=>{
 const dom=await ui(data);try{const d=dom.window.document;
 assert.equal(d.querySelector('#sessions button')?.textContent,'First');
 assert.equal(d.querySelector('#conversation-created')?.getAttribute('datetime'),data.created);
 assert.ok(d.querySelector('#toggle-sessions[aria-label="Toggle conversations"] canvas.pendant.stone'));
 const row=d.querySelector('#sessions button')!;
 assert.equal(row.hasAttribute('title'),false);
 assert.ok(row.getAttribute('aria-label')?.startsWith(row.textContent!));
 assert.equal(d.querySelector('.panel-bottom'),null);
 assert.equal(d.querySelectorAll('#messages .message').length,2);assert.deepEqual([...d.querySelectorAll('.message-text')].map(e=>e.textContent),['Hello','Finished.']);
 assert.match(d.querySelector('#activity')!.textContent!,/printf hello/);
 assert.match(d.querySelector('#activity')!.textContent!,/stdout: hello/);
 assert.equal(d.querySelector('#current-tool')?.hasAttribute('hidden'),true);
 }finally{dom.window.close();}
});
test('busy tool progress appears once in Activity, not conversation chrome; width control stays accessible',async()=>{
 const dom=await ui({...data,busy:true,currentTool:'read_file',activity:[{id:'active',name:'read_file',input:'owned fixture',output:'',status:'requested'}]},true);try{const d=dom.window.document;
 assert.equal(d.querySelectorAll('#current-tool').length,1);assert.equal(d.querySelector('#current-tool')!.hasAttribute('hidden'),true);assert.equal(d.querySelectorAll('#activity .tool-record.requested').length,1);assert.match(d.querySelector('#activity .tool-record.requested')!.textContent!,/read_file/);
 const handle=d.querySelector('#dock > .dock-split > .dock-divider')!;assert.equal(handle.getAttribute('role'),'separator');assert.equal(handle.getAttribute('tabindex'),'0');
 handle.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
 assert.equal(handle.getAttribute('aria-valuenow'),'12');assert.equal(dom.window.localStorage.getItem('augment-activity-width'),null);
 }finally{dom.window.close();}
});
test('Activity progress replaces predecessor and becomes failed evidence; keyboard close restores focus',async()=>{
 const value={...data,busy:true,currentTool:'run-command',activity:[{id:'active',name:'run-command',input:'owned fixture',output:'',status:'requested'}]},dom=await ui(value);try{const w=dom.window,d=w.document;
 value.currentTool='read_file';value.activity[0].name='read_file';await (w as any).refreshFixture();await new Promise(r=>setTimeout(r,10));assert.equal(d.querySelectorAll('#activity .tool-record.requested').length,1);assert.equal(d.querySelector('#activity .tool-record.requested summary')!.textContent,'read_file · requested');
 value.busy=false;value.activity[0].status='failed';value.activity[0].output='Fixture failed';await (w as any).refreshFixture();await new Promise(r=>setTimeout(r,10));assert.equal(d.querySelectorAll('#activity .tool-record.requested').length,0);assert.match(d.querySelector('#activity .tool-record.failed')!.textContent!,/Fixture failed/);assert.equal(d.querySelector('#current-tool')!.hasAttribute('hidden'),true);
 const corner=d.querySelector('#corner-right') as HTMLElement;corner.focus();corner.click();await new Promise(r=>setTimeout(r,10));assert.equal(d.body.classList.contains('right-collapsed'),true);assert.equal((d.querySelector('#activity-panel') as HTMLElement).inert,true);corner.click();await new Promise(r=>setTimeout(r,10));assert.equal(d.activeElement?.id,'corner-right');
 }finally{dom.window.close();}
});
test('mobile resize preserves server desktop layout without writing browser width preferences',async()=>{
 const dom=await ui(data);try{const w=dom.window,d=w.document;const before=d.querySelector('#dock > .dock-split > .dock-divider')?.getAttribute('aria-valuenow');Object.defineProperty(w,'innerWidth',{value:390,configurable:true});w.dispatchEvent(new w.Event('resize'));assert.equal((w as any).readWidgetSettings(),undefined);Object.defineProperty(w,'innerWidth',{value:1800,configurable:true});w.dispatchEvent(new w.Event('resize'));assert.equal(d.querySelector('#dock > .dock-split > .dock-divider')?.getAttribute('aria-valuenow'),before);assert.equal(w.localStorage.getItem('augment-activity-width'),null);
 }finally{dom.window.close();}
});
test('keyboard shared divider edits stay draft until Save and Cancel restores original ratio',async()=>{
 const dom=await ui(data,true);try{const w=dom.window,d=w.document;let h=d.querySelector('#dock > .dock-split > .dock-divider')!;h.dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true}));assert.equal(h.getAttribute('aria-valuenow'),'90');assert.equal((w as any).readWidgetSettings(),undefined);(d.querySelector('#layout-cancel') as HTMLElement).click();h=d.querySelector('#dock > .dock-split > .dock-divider')!;assert.equal(h.getAttribute('aria-valuenow'),'17');assert.equal(d.body.classList.contains('layout-editing'),false);
 }finally{dom.window.close();}
});
test('activity includes file operation paths and search evidence without patch bodies',async()=>{
 const {projectActivity}=await import('../../app/webui/activity.ts');
 const rows=projectActivity([{role:'assistant',content:JSON.stringify({kind:'tool',tool:'edit-file',arguments:{patch:'*** Begin Patch\n*** Add File: notes/demo.md\n+private body never projected\n*** End Patch'}})},{role:'tool',content:JSON.stringify({name:'edit-file',ok:true,data:{files:[{path:'notes/demo.md',operation:'add'}]}})},{role:'assistant',content:JSON.stringify({kind:'tool',tool:'cortex',arguments:{action:'search',query:'amber finch'}})},{role:'tool',content:JSON.stringify({name:'cortex',ok:true,data:{results:[{path:'notes/demo.md',start_line:2,excerpt:'Amber Finch result'}]}})}]);
 assert.match(rows[0].input,/notes\/demo.md/);assert.match(rows[0].output,/notes\/demo.md/);assert.ok(!JSON.stringify(rows).includes('private body'));
 assert.match(rows[1].input,/action: search/);assert.match(rows[1].input,/amber finch/);assert.match(rows[1].output,/Amber Finch result/);
});
test('activity projection bounds and redacts inputs/output without exposing arbitrary argument fields',async()=>{
 const {projectActivity}=await import('../../app/webui/activity.ts');
 const rows=projectActivity([{role:'assistant',content:JSON.stringify({kind:'tool',tool:'run-command',arguments:{command:'curl -H "Authorization: Bearer abc-secret" example.test',password:'private-value',env:{TOKEN:'hidden'}}})},{role:'tool',content:JSON.stringify({name:'run-command',ok:false,error:'token=secret-value',data:{stdout:'x'.repeat(100000),stderr:'<script>bad()</script>',api_key:'hidden-key'}})}]);
 assert.equal(rows.length,1);assert.equal(rows[0].status,'failed');assert.match(rows[0].input,/curl/);assert.match(rows[0].output,/script/);
 assert.ok(JSON.stringify(rows).length<10000);assert.ok(!rows[0].output.includes('undefined'));for(const secret of ['abc-secret','private-value','hidden-key','secret-value'])assert.ok(!JSON.stringify(rows).includes(secret));
 const json=projectActivity([{role:'tool',content:JSON.stringify({name:'read_file',ok:true,data:{content:'{"token":"json-secret"} https://name:password@example.test?api_key=url-secret'}})}]);
 for(const secret of ['json-secret','name:password','url-secret'])assert.ok(!JSON.stringify(json).includes(secret));
});
test('dock resize preserves bottom-follow intent instead of recapturing transient CSS geometry',async()=>{
 const dom=await ui(data);try{const w=dom.window,d=w.document,box=d.getElementById('messages')!;await new Promise(r=>setTimeout(r,50));let height=4000,client=500;Object.defineProperty(box,'scrollHeight',{get:()=>height});Object.defineProperty(box,'clientHeight',{get:()=>client});box.scrollTop=3500;box.dispatchEvent(new w.Event('scroll'));assert.equal(JSON.parse(w.sessionStorage.getItem('augment-reading-positions')!)[0][1].following,true);
 // New viewport CSS is applied before the dock's resize renderer runs.
 height=4500;client=100;d.dispatchEvent(new w.Event('augment-dock-before-layout'));height=4000;client=500;d.dispatchEvent(new w.Event('augment-dock-layout'));await new Promise(r=>setTimeout(r,50));assert.equal((d.getElementById('jump-latest') as HTMLElement).hidden,true);assert.equal(JSON.parse(w.sessionStorage.getItem('augment-reading-positions')!)[0][1].following,true);
 }finally{dom.window.close();}
});
