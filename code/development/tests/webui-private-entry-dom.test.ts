import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {JSDOM} from 'jsdom';
const product=resolve(process.env.AUGMENT_TEST_PRODUCT??resolve(import.meta.dirname,'../..'));
const {privateEntry}=await import(pathToFileURL(join(product,'app/webui/private-entry.ts')).href);
test('private confirmation accepts only explicit yes; abort and stale IDs cannot approve',async()=>{
 const controller=new AbortController(),entry=privateEntry(controller.signal);
 const result=entry.ask({kind:'confirmation',title:'Reset',target:'Synthetic details'}),id=entry.view()!.id;
 assert.equal(entry.answer({id,confirm:true}),400);assert.equal(entry.answer({id,confirm:'no'}),400);assert.equal(entry.answer({id,confirm:'yes',password:'synthetic'}),400);
 assert.equal(entry.answer({id,confirm:'yes'}),200);assert.equal(await result,true);assert.equal(entry.view(),null);assert.equal(entry.answer({id,confirm:'yes'}),409);
 const cancelled=entry.ask({kind:'confirmation',title:'Reset',target:'Synthetic details'});controller.abort();assert.equal(await cancelled,undefined);assert.equal(entry.view(),null);
});
test('private modal masks and clears fields, keeps edits during poll, pins answer to originating conversation and never stores input',async()=>{
 const dom=new JSDOM(await readFile(join(product,'app/webui/assets/index.html'),'utf8'),{url:'http://localhost',runScripts:'outside-only'});
 const w=dom.window,d=w.document,dialog=d.getElementById('private-entry-dialog') as any;
 dialog.showModal=()=>dialog.open=true;dialog.close=()=>{dialog.open=false;dialog.dispatchEvent(new w.Event('close'));};
 w.eval(await readFile(join(product,'app/webui/assets/private-entry.js'),'utf8'));
 const sent:any[]=[];let reject=false;
 const channel=(w as any).AugmentPrivateEntry.init(async(path:string,value:any)=>{sent.push({path,value});if(reject)throw Error('synthetic failure');});
 const input=(id:string)=>d.getElementById(id) as HTMLInputElement;
 const prompt={id:'one',kind:'credentials',title:'Synthetic',target:'process://local'};
 try{
  channel.show('session-one',prompt);assert.equal(dialog.open,true);assert.equal(input('private-password').type,'password');assert.equal(d.activeElement,input('private-username'));
  input('private-username').value='fixture-user';input('private-password').value='synthetic-private-value';channel.show('session-one',prompt);assert.equal(input('private-password').value,'synthetic-private-value');
  d.getElementById('private-entry-form')!.dispatchEvent(new w.Event('submit',{cancelable:true}));assert.equal(input('private-password').value,'');await new Promise(r=>setTimeout(r,0));assert.equal(dialog.open,false);assert.equal(sent[0].path,'/api/sessions/session-one/private-entry');
  channel.show('session-two',{...prompt,id:'two'});input('private-password').value='synthetic-cancel';dialog.dispatchEvent(new w.Event('cancel',{cancelable:true}));await new Promise(r=>setTimeout(r,0));assert.equal(JSON.stringify(sent[1].value),JSON.stringify({id:'two',cancel:true}));assert.equal(input('private-password').value,'');
  channel.show('session-update',{...prompt,id:'update'});input('private-password').value='synthetic-discard';(d.getElementById('message') as HTMLTextAreaElement).disabled=false;
  (d.getElementById('private-update') as HTMLButtonElement).click();assert.equal(dialog.open,false);assert.equal(input('private-password').value,'');assert.equal(d.activeElement?.id,'message');assert.equal(sent.length,2,'returning to composer must not submit a private answer or cancel');
  channel.show('session-update',{...prompt,id:'update'});assert.equal(dialog.open,false,'polling must not steal the composer back');channel.close();
  reject=true;channel.show('session-three',{...prompt,id:'three'});input('private-username').value='fixture';input('private-password').value='synthetic-failure';d.getElementById('private-entry-form')!.dispatchEvent(new w.Event('submit'));await new Promise(r=>setTimeout(r,0));assert.equal(input('private-password').value,'');assert.equal(input('private-username').value,'');assert.equal(sent.length,3);
  input('private-password').value='synthetic-navigation';w.dispatchEvent(new w.Event('pagehide'));assert.equal(input('private-password').value,'');assert.equal(dialog.open,false);assert.equal(w.localStorage.length,0);assert.equal(w.sessionStorage.length,0);assert.equal(d.body.textContent!.includes('synthetic-private-value'),false);
 }finally{dom.window.close();}
});
