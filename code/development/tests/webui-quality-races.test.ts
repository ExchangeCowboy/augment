import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {JSDOM} from 'jsdom';
const root=process.env.AUGMENT_QUALITY_RUNTIME??resolve(import.meta.dirname,'../..');
const load=(p:string)=>import(pathToFileURL(join(root,p)).href);

test('pending widget commits freeze all mutation paths and failed commits retain editable drafts',async()=>{
 const dom=new JSDOM(await readFile(join(root,'app/webui/assets/index.html'),'utf8'),{url:'http://127.0.0.1/?edit-layout',runScripts:'outside-only'});
 try{
  const w=dom.window,d=w.document;(w as any).structuredClone=structuredClone;w.eval(await readFile(join(root,'app/webui/assets/dock.js'),'utf8'));
  let settle:any,submitted:any;const api=async(p:string,body:any)=>p==='/api/widgets'&&body?(submitted=structuredClone(body),await new Promise((res,rej)=>settle={res,rej})):p==='/api/widgets'?{revision:0,layout:{axis:'x',ratio:.22,first:{axis:'y',ratio:.45,first:'backchatter',second:{axis:'y',ratio:.35,first:'agents',second:'conversations'}},second:{axis:'x',ratio:.74,first:'chat',second:'activity'}},appearances:{}}:p==='/api/self'?{id:'Augment'}:p.startsWith('/api/backchatter')?{records:[],next:null}:undefined;
  await (w as any).AugmentDock.init(api);
  const click=(id:string)=>(d.getElementById(id) as HTMLElement).click();
  for(const failure of ['HTTP 401','Network unavailable','HTTP 409']){
   const divider=d.querySelector('.dock-divider')!;divider.dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true}));
   click('layout-save');assert.ok(settle);const before=JSON.stringify(submitted);
   for(const id of ['layout-save','layout-cancel','layout-reset','widget-add-button','widget-move'])assert.equal((d.getElementById(id) as HTMLButtonElement).disabled,true,id);
   assert.ok([...d.querySelectorAll('.widget-handle')].every(e=>!(e as HTMLElement).draggable));
   // Invoke handlers directly too: DOM disabled state is not the mutation boundary.
   for(const id of ['layout-cancel','layout-reset','widget-add-button','widget-move'])(d.getElementById(id) as any).onclick();
   (d.querySelector('[data-widget-id=agents] .widget-remove') as any).onclick();
   divider.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Home',bubbles:true}));
   (d.querySelector('.agent-row') as any).oncontextmenu({preventDefault(){}});
   const anchor=d.querySelector('a[href]')!;const event=new w.MouseEvent('click',{bubbles:true,cancelable:true});anchor.dispatchEvent(event);assert.ok(event.defaultPrevented);
   assert.equal(d.querySelector('dialog[open]'),null);assert.equal(divider.getAttribute('aria-valuenow'),'90');assert.equal(d.querySelectorAll('[data-widget-id]').length,5);assert.equal(JSON.stringify(submitted),before);
   settle.rej(new Error(failure));await new Promise(r=>setImmediate(r));
   assert.ok(d.body.classList.contains('layout-editing'));assert.equal((d.getElementById('layout-cancel') as HTMLButtonElement).disabled,false);assert.equal(d.querySelector('.dock-divider')!.getAttribute('aria-valuenow'),'90');
  }
  click('layout-save');settle.res({...submitted,revision:1});await new Promise(r=>setImmediate(r));assert.ok(!d.body.classList.contains('layout-editing'));
 }finally{dom.window.close();}
});

test('authenticated passive export racing committed SendMessage receipt never freezes a null shared task association',async(t)=>{
 const {A2AServer}=await load('mods/a2a/tools/a2a/server.ts'),{A2AClient}=await load('mods/a2a/tools/a2a/client.ts'),{communicationPage}=await load('mods/a2a/communication-page.ts');
 const data=await mkdtemp(join(tmpdir(),'quality-task-binding-'));const env={Sender:'synthetic-sender',Receiver:'synthetic-receiver',Observer:'synthetic-observer'};
 const cfg=(id:string,peers:Record<string,string>)=>({enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:id,bind_host:'127.0.0.1',bind_port:0,incoming_policy:'isolated_while_interactive',max_workers:1,channels:{Review:{members:['Sender','Receiver','Observer']}},peers:Object.fromEntries(Object.entries(peers).map(([name,url])=>[name,{agent_id:name,url,protocol_version:'1.0',credential_env:id,inbound_credential_env:name,channels:['Review']}]))});
 let receiver:any,senderServer:any,sender:any,observer:any,release:any,pendingSend:any;const nativeFetch=globalThis.fetch;
 try{
  receiver=new A2AServer(join(data,'Receiver'),cfg('Receiver',{Sender:'http://127.0.0.1:1/',Observer:'http://127.0.0.1:2/'}),env);const url=await receiver.listen(0);
  const senderCfg=cfg('Sender',{Receiver:url,Observer:'http://127.0.0.1:2/'});senderServer=new A2AServer(join(data,'Sender'),senderCfg,env);const senderUrl=await senderServer.listen(0);
  const observerCfg=cfg('Observer',{Sender:senderUrl,Receiver:url});sender=new A2AClient(join(data,'Sender'),senderCfg,env);observer=new A2AClient(join(data,'Observer'),observerCfg,env);
  const publicText='@Receiver Exact full native request\n'+('🦉λ meaningful teaching and replies\n'.repeat(1000));
  let committed:any;let barrier=new Promise<void>(r=>release=r),seen=new Promise<void>(r=>committed=r),drop=false;
  globalThis.fetch=async(input:any,init:any)=>{const response=await nativeFetch(input,init);if(init?.method==='POST'&&String(init.body).includes('task-binding-race')&&!String(input).includes('/communications/')){committed();await barrier;if(drop)throw Error('Lost receipt after real commit');}return response;};
  const input={messageId:'task-binding-race',text:'PRIVATE execution context',channel:'Review',publicText};const pending=pendingSend=sender.send('Receiver',input);await seen;
  assert.ok(!sender.full.export('Receiver',0).chunks.some((c:any)=>c.id==='out:'+input.messageId),'participant immutable request also waits for committed binding');
  await observer.syncFullMessages('Sender');assert.equal(communicationPage(join(data,'Observer'),'Observer',{limit:100}).records.length,0,'pending attempt is not a finalized shared request');
  const wrong=await nativeFetch(senderUrl+'communications/sync',{method:'POST',headers:{authorization:'Bearer wrong','content-type':'application/json','a2a-version':'1.0'},body:'{"after":0}'});assert.equal(wrong.status,401);await wrong.text();
  release();const receipt=await pending;assert.equal(receipt.delivery,'received');await observer.syncFullMessages('Sender');
  const check=()=>{const records=communicationPage(join(data,'Observer'),'Observer',{limit:100,taskId:receipt.taskId}).records;assert.equal(records.length,1);assert.equal(records[0].text,publicText);};check();
  assert.equal((await sender.send('Receiver',input)).taskId,receipt.taskId);await observer.syncFullMessages('Sender');check();observer.close();observer=new A2AClient(join(data,'Observer'),observerCfg,env);await observer.syncFullMessages('Sender');check();
  // A second committed send loses its receipt. Its durable attempt prevents replay;
  // authenticated owner reconciliation later publishes a fresh finalized association.
  drop=true;barrier=new Promise<void>(r=>release=r);seen=new Promise<void>(r=>committed=r);
  const uncertainInput={...input,messageId:'task-binding-race-uncertain'};const uncertain=sender.send('Receiver',uncertainInput);await seen;await observer.syncFullMessages('Sender');release();assert.equal((await uncertain).delivery,'outcome_unknown');sender.close();sender=new A2AClient(join(data,'Sender'),senderCfg,env);assert.equal((await sender.send('Receiver',uncertainInput)).delivery,'outcome_unknown');assert.equal(receiver.store.page('Sender',0,10).total,2,'restart/duplicate must never replay the committed uncertain attempt');assert.ok(communicationPage(join(data,'Sender'),'Sender',{limit:100}).records.some((r:any)=>r.id==='out:'+uncertainInput.messageId&&r.text===uncertainInput.text),'uncertain full native input remains durable and private');
  await observer.syncFullMessages('Sender');assert.equal(communicationPage(join(data,'Observer'),'Observer',{limit:100}).records.length,1);
  const tasks=receiver.store.page('Sender',0,10);const task=tasks.tasks?.find((t:any)=>t.id!==receipt.taskId)??tasks.find?.((t:any)=>t.id!==receipt.taskId);assert.ok(task,'real uncertain remote task retained');
  drop=false;const reconciled=await sender.reconcileReceipt('Receiver',uncertainInput.messageId,task.id,'Fixture inspected authenticated destination task');assert.equal(reconciled.delivery,'received');await observer.syncFullMessages('Sender');assert.equal(communicationPage(join(data,'Observer'),'Observer',{limit:100,taskId:task.id}).records[0].text,publicText);
 t.diagnostic(JSON.stringify({root,taskId:receipt.taskId,reconciledTaskId:task.id,fullRequestCharacters:publicText.length,pendingAuthenticatedImportEmpty:true,observerTaskFilteredExactAfterRestart:true,wrongPrincipalRejected:true,uncertainRestartNoReplay:true,remoteTaskCount:receiver.store.page('Sender',0,10).total}));
 }finally{release?.();await pendingSend;globalThis.fetch=nativeFetch;sender?.close();observer?.close();await senderServer?.close();await receiver?.close();await rm(data,{recursive:true,force:true});}
});
