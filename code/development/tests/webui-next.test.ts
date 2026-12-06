import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
const assets=new URL('../../app/webui/assets/',import.meta.url);
const wait=()=>new Promise(r=>setTimeout(r,25));
test('native Activity IDs remain stable on result arrival and distinguish repeated calls',async()=>{
 const {projectActivity}=await import('../../app/webui/activity.ts');const request={role:'assistant' as const,content:JSON.stringify({kind:'tool',tool:'read_file',arguments:{path:'a'}})},result={role:'tool' as const,content:JSON.stringify({name:'read_file',ok:true,data:{content:'result'}})};
 const before=projectActivity([request]),after=projectActivity([request,result,request]);assert.ok((before[0] as any).id);assert.equal((before[0] as any).id,(after[0] as any).id);assert.notEqual((after[0] as any).id,(after[1] as any).id);
});
async function fixture(){
 const a={id:'one',title:'One',created:'2026-01-01',updated:'2026-01-01',busy:false,error:null as string|null,completed:4,history:[] as any[],activity:[] as any[]};
 const b={...a,id:'two',title:'Two',completed:7};const list=[a,b];
 const dom=new JSDOM(await readFile(new URL('index.html',assets),'utf8'),{url:'http://localhost:9007',runScripts:'outside-only',pretendToBeVisual:true});const w=dom.window,d=w.document;
 w.matchMedia=()=>({matches:false}) as any;w.setInterval=((fn:any)=>{(w as any).tick=fn;return 0;}) as any;
 w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
 Object.defineProperty(d.querySelector('.layout'),'clientWidth',{get:()=>w.innerWidth});Object.defineProperty(d.querySelector('#sessions-panel'),'offsetWidth',{value:264});
 w.fetch=(async(path:any,init:any)=>{const p=String(path);let value:any;
 if(p==='/api/self')value={id:'Augment2',agents:[{id:'Augment2',self:true}]};else if(p.startsWith('/api/sessions?')||p==='/api/sessions')value={sessions:list};else if(p.endsWith('/draft'))value={text:'',revision:0};else if(p==='/api/presentation')value={name:'Augment2',accent:'#169CAC'};else if(p.endsWith('/metadata')){const s=list.find(s=>p.includes(s.id))!;s.title=JSON.parse(init.body).title;value=s;}else value=list.find(s=>p.endsWith('/'+s.id));return {status:200,ok:true,json:async()=>value};}) as any;
 for(const script of [...d.querySelectorAll('script[src]')])w.eval(await readFile(new URL(script.getAttribute('src')!.split('/').at(-1)!,assets),'utf8'));
 await wait();return {a,b,w,d,dom,tick:async()=>{await (w as any).tick();await wait();}};
}
test('seven skill notices and repeated tool events stay out of conversation DOM and do not rebuild ordinary messages',async()=>{
 const f=await fixture();try{
  f.a.history=[{role:'user',content:'Ordinary question'},{role:'assistant',content:'Ordinary answer'}];await f.tick();
  const message=f.d.querySelector('#messages .assistant');
  (f.a as any).skillChanges=Array.from({length:7},(_,i)=>({id:'skill-'+i,action:'Created',name:'skill-'+i,summary:'Saved skill fixture'}));
  f.a.activity=[...(f.a as any).skillChanges.map((r:any)=>({id:r.id,name:r.action+' skill: '+r.name,input:'',output:r.summary,status:'completed'})),...Array.from({length:12},(_,i)=>({id:'tool-'+i,name:'clock',input:'',output:'fixture result',status:'completed'}))];
  await f.tick();
  assert.equal(f.d.querySelectorAll('#messages .skill-change').length,0);
  assert.equal(f.d.querySelector('#messages .assistant'),message);
  assert.equal(f.d.querySelectorAll('#messages .message').length,2);
  assert.equal(f.d.querySelectorAll('#activity details').length,19);
  assert.equal(f.d.querySelector('#messages')?.textContent?.includes('Created skill'),false);
 }finally{f.dom.window.close();}
});
test('assistant Markdown yields safe semantic DOM while user text stays literal',async()=>{
 const f=await fixture();try{f.a.history=[{role:'user',content:'**literal**'},{role:'assistant',content:'# Heading\n\n**bold** and *emphasis* with `code` [safe](https://example.test/path).\n\n> quoted\n\n- first\n  - nested\n\n```js\n<script>window.XSS=1</script>\n```\n\n| A | B |\n| --- | --- |\n| x | y |\n\n[bad](javascript:alert(1)) [data](data:text/html,evil) [encoded](java&#x73;cript:alert(1)) <img src=x onerror="window.XSS=1">'}];await f.tick();
 assert.equal(f.d.querySelector('.assistant h1')?.textContent,'Heading');assert.equal(f.d.querySelector('.assistant strong')?.textContent,'bold');assert.equal(f.d.querySelector('.assistant em')?.textContent,'emphasis');assert.equal(f.d.querySelectorAll('.assistant ul ul').length,1);assert.ok(f.d.querySelector('.assistant blockquote'));assert.ok(f.d.querySelector('.assistant pre code'));assert.ok(f.d.querySelector('.assistant table'));assert.equal(f.d.querySelector('.user .message-text')?.textContent,'**literal**');
 const links=[...f.d.querySelectorAll('.assistant a')];assert.equal(links.length,1);assert.equal(links[0].getAttribute('href'),'https://example.test/path');assert.equal(f.d.querySelectorAll('#messages script,#messages img,#messages [onerror]').length,0);assert.equal((f.w as any).XSS,undefined);
 }finally{f.dom.window.close();}
});
async function markdownFixture(){const dom=new JSDOM('<main></main>',{runScripts:'outside-only'});dom.window.eval(await readFile(new URL('markdown.js',assets),'utf8'));const main=dom.window.document.querySelector('main')!;return {dom,main,render:(text:string)=>(dom.window as any).AugmentMarkdown.render(main,text)};}
test('bare HTTP URLs activate at boundaries with punctuation and balanced parentheses',async()=>{
 const f=await markdownFixture();try{f.render('Read https://example.test/path?q=1#part. (http://example.test/a_(b)). HTTPS://example.test/upper, https://example.test/end!');assert.deepEqual([...f.main.querySelectorAll('a')].map(a=>a.href),['https://example.test/path?q=1#part','http://example.test/a_(b)','https://example.test/upper','https://example.test/end']);for(const a of f.main.querySelectorAll('a')){assert.equal(a.target,'_blank');assert.equal(a.rel,'noopener noreferrer');}assert.equal(f.main.textContent,'Read https://example.test/path?q=1#part. (http://example.test/a_(b)). HTTPS://example.test/upper, https://example.test/end!');}finally{f.dom.window.close();}
});
test('bare URLs trim surrounding bracket brace and sentence punctuation without dropping nested URL parentheses',async()=>{
 const f=await markdownFixture();try{f.render('See [https://example.test/p], {https://example.test/q}; https://example.test/a_(b_(c)).');assert.deepEqual([...f.main.querySelectorAll('a')].map(a=>a.href),['https://example.test/p','https://example.test/q','https://example.test/a_(b_(c))']);}finally{f.dom.window.close();}
});
test('Markdown images remain wholly literal including URL labels and nested parentheses',async()=>{
 const f=await markdownFixture();try{const text='![label](https://example.test/image.png) ![https://example.test/label](https://example.test/a_(b).png)';f.render(text);assert.equal(f.main.textContent,text);assert.equal(f.main.querySelectorAll('a,img').length,0);}finally{f.dom.window.close();}
});
test('autolinks exclude code HTML unsafe links and embedded URL substrings',async()=>{
 const f=await markdownFixture();try{const text='`https://example.test/code`\n\n```\nhttps://example.test/fenced\n```\n\n<img src="https://example.test/image" onerror="alert(1)"> <https://example.test/literal> [https://example.test/label](javascript:alert(1)) [bad](https://user:pass@example.test/a_(b)) xhttps://example.test/embedded javascript:https://example.test/embedded https://user:pass@example.test/x https://example.test/a\\evil https://example.test/a\u0000evil';f.render(text);assert.equal(f.main.querySelectorAll('a,img,script,[onerror]').length,0);assert.match(f.main.textContent!,/\[https:\/\/example.test\/label\]\(javascript:alert\(1\)\)/);f.render('[http](http://example.test/) [mail](mailto:owner@example.test) [https](https://example.test/a_(b))');assert.deepEqual([...f.main.querySelectorAll('a')].map(a=>a.href),['http://example.test/','mailto:owner@example.test','https://example.test/a_(b)']);const api=(f.dom.window as any).AugmentMarkdown;for(const value of ['javascript:alert(1)','data:text/html,x','file:///x','/relative','java&#x73;cript:x','https://u:p@example.test','https://example.test/\\x','https://example.test/\u0000x',' https://example.test','https://example.test/\tx'])assert.equal(api.safeURL(value),null,value);}finally{f.dom.window.close();}
});
test('Activity newest first preserves grouping and expansion by stable identity across update/switch',async()=>{
 const f=await fixture();try{f.a.activity=[{id:'old',name:'old',input:'input old',output:'result old',status:'completed'},{id:'new',name:'new',input:'input new',output:'',status:'requested'}];await f.tick();
 const cards=f.d.querySelectorAll<HTMLDetailsElement>('#activity details');assert.match(cards[0].textContent!,/^new/);cards[1].open=false;cards[1].dispatchEvent(new f.w.Event('toggle'));f.a.activity[1].output='result new';f.a.activity[1].status='completed';await f.tick();assert.equal(f.d.querySelectorAll<HTMLDetailsElement>('#activity details')[1].open,false);assert.match(f.d.querySelectorAll<HTMLDetailsElement>('#activity details')[0].textContent!,/input new.*result new/s);
 (f.d.querySelectorAll('#sessions button')[1] as HTMLElement).click();await wait();(f.d.querySelectorAll('#sessions button')[0] as HTMLElement).click();await wait();assert.equal(f.d.querySelectorAll<HTMLDetailsElement>('#activity details')[1].open,false);
 assert.equal(f.d.querySelector('#sessions-panel')?.getAttribute('data-widget-id'),'conversations');assert.equal(f.d.querySelector('#activity-panel')?.getAttribute('data-widget-id'),'activity');
 }finally{f.dom.window.close();}
});
test('completion baseline excludes history; background success persists until click, failed/busy rows not selected',async()=>{
 const f=await fixture();try{assert.equal(f.d.querySelectorAll('#sessions .unseen').length,0);f.b.busy=true;await f.tick();assert.equal(f.d.querySelectorAll('#sessions .selected').length,1);assert.equal(f.d.querySelectorAll('#sessions .unseen').length,0);f.b.busy=false;f.b.completed++;await f.tick();assert.equal(f.d.querySelectorAll('#sessions .unseen').length,1);assert.match(f.w.localStorage.getItem('augment-web-completions')!,/two/);await f.tick();assert.equal(f.d.querySelectorAll('#sessions .unseen').length,1);(f.d.querySelector('#sessions .unseen') as HTMLElement).click();await wait();await f.tick();assert.equal(f.d.querySelectorAll('#sessions .unseen').length,0);f.a.busy=false;f.a.error='Turn failed';await f.tick();assert.equal(f.d.querySelectorAll('#sessions .unseen').length,0);
 }finally{f.dom.window.close();}
});
test('initial historical selection is retained so reload cannot acknowledge another newly completed session',async()=>{
 const f=await fixture();try{assert.equal(f.w.localStorage.getItem('augment-web-session'),'one');}finally{f.dom.window.close();}
});
test('keyboard/mobile rename alternative and self-only accessible wordmark dropdown',async()=>{
 const f=await fixture();try{const word=f.d.querySelector('#agent-menu-toggle') as HTMLButtonElement;assert.equal(word?.tagName,'BUTTON');word.click();await wait();assert.equal(word.getAttribute('aria-expanded'),'true');assert.equal(f.d.querySelectorAll('#agent-menu [role=menuitem]').length,1);assert.match(f.d.querySelector('#agent-menu')!.textContent!,/Augment2/);
 const row=f.d.querySelector('#sessions button')!;row.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'F2',bubbles:true}));await wait();assert.equal(f.d.querySelector('#conversation-menu')?.hasAttribute('hidden'),false);(f.d.querySelector('#rename-conversation') as HTMLElement).click();const input=f.d.querySelector('#rename-title') as HTMLInputElement;assert.ok(input);input.value='Renamed';(f.d.querySelector('#rename-form') as HTMLFormElement).dispatchEvent(new f.w.Event('submit',{cancelable:true,bubbles:true}));await wait();assert.equal(f.a.title,'Renamed');assert.match(f.d.querySelector('#sessions')!.textContent!,/Renamed/);assert.ok(f.d.querySelector('#conversation-actions'));
 }finally{f.dom.window.close();}
});
