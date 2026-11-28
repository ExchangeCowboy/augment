import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {FullMessages} from '../../mods/a2a/tools/a2a/full-messages.ts';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {TeachStore} from '../../mods/teach-agent/tools/teach-agent/store.ts';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {A2AService} from '../../mods/a2a/service.ts';
import {A2AClient} from '../../mods/a2a/tools/a2a/client.ts';
import {Backchatter} from '../../mods/a2a/tools/a2a/backchatter.ts';
import {communicationPage} from '../../mods/a2a/communication-page.ts';
import type {A2AConfig} from '../../mods/a2a/tools/a2a/config.ts';

test('full-message wire pages are bounded, exact, origin-authenticated, membership-scoped and immutable',()=>{
 const cfg=(id:string):A2AConfig=>({enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:id,bind_host:'127.0.0.1',bind_port:9935,incoming_policy:'isolated_while_interactive',max_workers:1,channels:{Review:{members:['Sender','Receiver','Observer']}},peers:Object.fromEntries(['Sender','Receiver','Observer'].filter(n=>n!==id).map(n=>[n,{agent_id:n,url:'http://127.0.0.1:9935/',protocol_version:'1.0',credential_env:'AUGMENT_A2A_OUT',inbound_credential_env:'AUGMENT_A2A_IN',channels:['Review']}]))});
 const a=new DatabaseSync(':memory:'),o=new DatabaseSync(':memory:');
 try{
  const sender=new FullMessages(a,cfg('Sender')),observer=new FullMessages(o,cfg('Observer'));assert.equal(a.prepare('PRAGMA busy_timeout').get()!.timeout,5000,'projection connections must retain bounded cross-process writer waiting');const text=('λ\\\n').repeat(10000);
  sender.publish({id:'private',recipient:'Receiver',kind:'request',taskId:'private-task',channel:null,text:'UNRELATED_PRIVATE_SENTINEL'});
  for(let i=0;i<5;i++)sender.publish({id:'shared-'+i,recipient:'Receiver',kind:'request',taskId:'shared-task',channel:'Review',text:text+i});
  const first=sender.export('Observer',0);assert.ok(!JSON.stringify(first).includes('UNRELATED_PRIVATE_SENTINEL'));assert.throws(()=>observer.import('Receiver',first));
  assert.throws(()=>observer.import('Sender',{...first,chunks:first.chunks.map(c=>({...c,channel:'unapproved'}))}));
  let batch=first,pages=0;for(;;){assert.ok(Buffer.byteLength(JSON.stringify(batch))<=256000);pages++;const more=observer.import('Sender',batch);if(!more)break;batch=sender.export('Observer',observer.cursor('Sender'));}
  assert.ok(pages>1,'large exact messages must page, not truncate');const rows=o.prepare('SELECT text FROM communications ORDER BY sequence').all() as {text:string}[];assert.deepEqual(rows.map(r=>r.text),Array.from({length:5},(_,i)=>text+i));
  const after=observer.cursor('Sender');observer.import('Sender',sender.export('Observer',after));assert.equal(o.prepare('SELECT COUNT(*) AS n FROM communications').get()!.n,5);
  const changed={...first.chunks[0],sequence:after+1,text:'tampered'};assert.throws(()=>observer.import('Sender',{version:1,chunks:[changed],through:after+1,more:false}));assert.equal(observer.cursor('Sender'),after);
  const revoked=cfg('Observer');revoked.channels={};for(const peer of Object.values(revoked.peers))peer.channels=[];new FullMessages(o,revoked);assert.equal(o.prepare('SELECT COUNT(*) AS n FROM communication_channels').get()!.n,0);
 }finally{a.close();o.close();}
});

test('projection writes wait for a real independent SQLite writer instead of failing the service',async()=>{
 const root=mkdtempSync(join(tmpdir(),'projection-lock-')),file=join(root,'a2a.db'),db=new DatabaseSync(file);
 const config:A2AConfig={enabled:true,inbound_enabled:true,backchatter_enabled:false,agent_id:'Sender',bind_host:'127.0.0.1',bind_port:9935,incoming_policy:'isolated_while_interactive',max_workers:1,channels:{},peers:{Receiver:{agent_id:'Receiver',url:'http://127.0.0.1:9936/',protocol_version:'1.0',credential_env:'AUGMENT_A2A_OUT',inbound_credential_env:'AUGMENT_A2A_IN',channels:[]}}};
 const projection=new FullMessages(db,config);
 const script=`import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync(${JSON.stringify(file)});db.exec('BEGIN IMMEDIATE');console.log('locked');setTimeout(()=>{db.exec('COMMIT');db.close();},300);`;
 const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['ignore','pipe','pipe']});const done=once(child,'exit');
 try{await once(child.stdout!,'data');projection.publish({id:'contended',recipient:'Receiver',kind:'status',taskId:null,channel:null,text:'Exact durable message after bounded writer wait.'});assert.equal(db.prepare('SELECT COUNT(*) AS n FROM communications').get()!.n,1);assert.equal((await done)[0],0);}
 finally{await done;db.close();rmSync(root,{recursive:true,force:true});}
});

test('native teaching tool exposes explicit channel sharing, not an implicit broadcast',()=>{
 const spec=JSON.parse(readFileSync(new URL('../../mods/teach-agent/tools/teach-agent/tool.json',import.meta.url),'utf8'));assert.equal(spec.parameters.properties.channel?.type,'string');assert.ok(!spec.parameters.required.includes('channel'));
});

test('authenticated channel members retain full multiline results passively without GetTask, including restart',async()=>{
 const root=mkdtempSync(join(tmpdir(),'full-projection-')),a=join(root,'a'),b=join(root,'b'),o=join(root,'o');
 const channels={Review:{members:['Sender','Receiver','Observer']}};
 const env={S:'synthetic-sender-token',R:'synthetic-receiver-token',O:'synthetic-observer-token'};
 const config=(id:string,peers:Record<string,string>):A2AConfig=>({enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:id,bind_host:'127.0.0.1',bind_port:0,incoming_policy:'isolated_while_interactive',max_workers:1,channels,peers:Object.fromEntries(Object.entries(peers).map(([name,url])=>[name,{agent_id:name,url,protocol_version:'1.0',channels:['Review'],credential_env:id[0],inbound_credential_env:name[0]}]))});
 const text='Exact full reply\n'+('long multiline content\n'.repeat(2000));let calls=0;
 const service=new A2AService(b,config('Receiver',{Sender:'http://127.0.0.1:1/',Observer:'http://127.0.0.1:2/'}),()=>({async next(){calls++;return {kind:'reply',message:text};}}),env);
 let sender:A2AClient|undefined,observer:A2AClient|undefined,copy:Backchatter|undefined;
 try{
  const url=await service.server.listen(0);sender=new A2AClient(a,config('Sender',{Receiver:url}),env);observer=new A2AClient(o,config('Observer',{Receiver:url}),env);copy=new Backchatter(o,'Observer',channels);
  const sent=await sender.send('Receiver',{messageId:'full-request',text:'private execution context',channel:'Review',publicText:'@Receiver Deliberately shared request.'});await service.step();
  await observer.syncJournal('Receiver',copy);
  const page=communicationPage(o,'Observer',{limit:100});assert.ok(page.records.some(r=>r.text===text),'observer must retain exact full reply, not a summary');assert.ok(!JSON.stringify(page).includes('private execution context'));
  assert.ok(page.records.some(r=>r.taskId===sent.taskId));assert.equal(calls,1);
  observer.close();observer=new A2AClient(o,config('Observer',{Receiver:url}),env);await observer.syncJournal('Receiver',copy);assert.equal(communicationPage(o,'Observer',{limit:100}).records.filter(r=>r.text===text).length,1);assert.equal(calls,1);
 }finally{copy?.close();sender?.close();observer?.close();await service.close();rmSync(root,{recursive:true,force:true});}
});

test('permitted teaching instructions, incompatible refusal and successful demonstration reach authorized observers',async()=>{
 const root=mkdtempSync(join(tmpdir(),'teaching-projection-')),b=join(root,'b'),a=join(root,'a'),o=join(root,'o');
 const channels={Review:{members:['Sender','Receiver','Observer']}};const env={S:'synthetic-sender-token',R:'synthetic-receiver-token',O:'synthetic-observer-token'};
 const config=(id:string,peers:Record<string,string>):A2AConfig=>({enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:id,bind_host:'127.0.0.1',bind_port:0,incoming_policy:'isolated_while_interactive',max_workers:1,channels,peers:Object.fromEntries(Object.entries(peers).map(([name,url])=>[name,{agent_id:name,url,protocol_version:'1.0',channels:['Review'],credential_env:id[0],inbound_credential_env:name[0]}]))});
 mkdirSync(join(b,'config'),{recursive:true});for(const name of ['teach-agent','cortex'])writeFileSync(join(b,'config',name+'.toml'),'enabled = true\n');
 let calls=0;const reply='Actual successful teaching demonstration response.';
 const service=new A2AService(b,config('Receiver',{Sender:'http://127.0.0.1:1/',Observer:'http://127.0.0.1:2/'}),()=>({async next(){calls++;return {kind:'reply',message:reply};}}),env);
 let sender:A2AClient|undefined,observer:A2AClient|undefined;
 try{
  const url=await service.server.listen(0);sender=new A2AClient(a,config('Sender',{Receiver:url}),env);observer=new A2AClient(o,config('Observer',{Receiver:url}),env);
  for(const id of ['refused','successful']){
   const permits=new TeachStore(b);try{permits.permit('Sender',id,['Lesson.md'],'Demonstrate the reviewed exact lesson.');}finally{permits.close();}
   const text='Actual teaching instruction '+id+'\nPreserve exact multiline lesson.';const bundle={documents:[{path:'Lesson.md',content:text,revision:createHash('sha256').update(text).digest('hex')}],requirements:{platforms:[],tools:id==='refused'?['unavailable_capability']:[]}};
   const result=await sender.teach('Receiver',{action:'import',id,bundle,channel:'Review'}) as {phase:string};assert.equal(result.phase,id==='refused'?'incompatible':'copied');
   for(const [r,local]of [[a,'Sender'],[b,'Receiver']])assert.ok(communicationPage(r,local,{limit:100}).records.some(r=>r.text.includes('Actual teaching instruction '+id)));
  }
  await service.step();await observer.syncFullMessages('Receiver');await sender.syncFullMessages('Receiver');
  const records=communicationPage(o,'Observer',{limit:100}).records;assert.ok(records.some(r=>r.text.includes('unavailable_capability')),'meaningful refusal remains visible');assert.ok(records.some(r=>r.text===reply),'authorized observer sees actual successful demonstration without status/GetTask');assert.equal(calls,1);
  observer.close();observer=new A2AClient(o,config('Observer',{Receiver:url}),env);await observer.syncFullMessages('Receiver');assert.ok(communicationPage(o,'Observer',{limit:100}).records.some(r=>r.text===reply));assert.equal(calls,1);
 }finally{sender?.close();observer?.close();await service.close();rmSync(root,{recursive:true,force:true});}
});

