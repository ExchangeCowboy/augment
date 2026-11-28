import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {FullMessages} from '../../mods/a2a/tools/a2a/full-messages.ts';
import {communicationPage} from '../../mods/a2a/communication-page.ts';
import type {A2AConfig} from '../../mods/a2a/tools/a2a/config.ts';
test('communication time orders delayed multi-origin imports, ties and unknown history with complete stable cursor paging',async()=>{
 const root=mkdtempSync(join(tmpdir(),'communication-order-'));mkdirSync(join(root,'data/a2a'),{recursive:true});
 const config=(id:string):A2AConfig=>({agent_id:id,enabled:true,inbound_enabled:true,backchatter_enabled:true,bind_host:'127.0.0.1',bind_port:0,incoming_policy:'isolated_while_interactive',max_workers:1,channels:{Review:{members:['Sender','Receiver','Observer']}},peers:Object.fromEntries(['Sender','Receiver','Observer'].filter(n=>n!==id).map(n=>[n,{agent_id:n,url:'http://127.0.0.1:1/',protocol_version:'1.0',credential_env:'SYNTHETIC',inbound_credential_env:'SYNTHETIC',channels:['Review']}]))});
 const a=new DatabaseSync(':memory:'),b=new DatabaseSync(':memory:'),o=new DatabaseSync(join(root,'data/a2a/a2a.db'));
 try{
  o.exec("CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT);INSERT INTO metadata VALUES('local_agent_id','Observer')");
  const older=new FullMessages(a,config('Sender')),newer=new FullMessages(b,config('Receiver')),observer=new FullMessages(o,config('Observer'));
  const publish=(full:FullMessages,id:string)=>full.publish({id,recipient:full===older?'Receiver':'Sender',kind:'reply',taskId:'exchange',channel:'Review',text:id});
  publish(older,'older');await new Promise(r=>setTimeout(r,20));publish(newer,'newer');
  observer.import('Receiver',newer.export('Observer',0));observer.import('Sender',older.export('Observer',0));
  assert.deepEqual(communicationPage(root,'Observer',{limit:100}).records.map(r=>r.text),['newer','older'],'delayed old origin must not jump above newer communication');
  const at=new Date().toISOString();const insert=o.prepare("INSERT INTO communications(id,sender,recipient,kind,task_id,text,at,channel) VALUES (?,'Sender','Receiver','reply','exchange',?,?,'Review')");
  for(const id of ['tie-a','tie-b','historical-a','historical-b'])insert.run(id,id,id.startsWith('historical')?null:at);
  const expected=communicationPage(root,'Observer',{limit:100}).records;
  assert.deepEqual(expected.slice(-2).map(r=>r.text),['historical-b','historical-a']);
  const all:any[]=[];let before: string|number|undefined;
  do{const page=communicationPage(root,'Observer',{limit:1,before});all.push(...page.records);before=page.next??undefined;}while(before);
  assert.deepEqual(all,expected);assert.equal(new Set(all.map(r=>r.id)).size,expected.length);
  // A delayed import inserted below the first page remains reachable from its time cursor.
  const first=communicationPage(root,'Observer',{limit:1});insert.run('delayed-middle','delayed-middle',new Date(Date.parse(at)-1).toISOString());
  const rest:any[]=[];before=first.next??undefined;while(before){const p=communicationPage(root,'Observer',{limit:1,before});rest.push(...p.records);before=p.next??undefined;}
  assert.ok(rest.some(r=>r.id==='delayed-middle'));assert.equal(new Set([first.records[0],...rest].map(r=>r.id)).size,expected.length+1);
 }finally{a.close();b.close();o.close();rmSync(root,{recursive:true,force:true});}
});
