import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {parseAction} from '../../app/providers/protocol.ts';
import {actionFields} from '../../app/action-fields.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {Vault} from '../../mods/password-vault/store.ts';
import {TeachStore} from '../../mods/teach-agent/tools/teach-agent/store.ts';
import {A2AServer} from '../../mods/a2a/tools/a2a/server.ts';
import {createDocument,readDocument} from '../../mods/cortex/store.ts';
const root=()=>{const r=mkdtempSync(join(tmpdir(),'rest-tools-'));for(const d of ['config','identity','skills','workspace'])mkdirSync(join(r,d));writeFileSync(join(r,'config/mods.toml'),'[mods]\nclock=true\nremember=true\na2a=true\ncortex=true\nteach-agent=true\npassword-vault=true\npassword-vault-lite=false\n');writeFileSync(join(r,'config/augment.toml'),'');writeFileSync(join(r,'identity/user.md'),'Owner notes');writeFileSync(join(r,'identity/augment.md'),'Owner identity');return r;};
const dirty=(name:string,args:any)=>Object.fromEntries(Object.keys(actionFields[name]).length?Object.entries({...Object.fromEntries([...new Set(Object.values(actionFields[name]).flat())].filter(k=>!actionFields[name][args.action??'sample'].includes(k)).map(k=>[k,{ignored:['wrong',false,42]}])),...args}):[]);
const make=(r:string)=>new Tools({skills:new Skills(join(r,'skills'),join(r,'skills','.revisions')),cwd:join(r,'workspace')});
async function invoke(t:Tools,name:string,args:any,noise=true){const a=parseAction(JSON.stringify({action:{kind:'tool',tool:name,arguments:noise?dirty(name,args):args}}),t.specs());assert.equal(a.kind,'tool');if(a.kind!=='tool')throw Error('Not tool');return t.execute(a.tool,a.arguments);}
test('real parser and dispatcher: clock, remember and private vault state boundaries',async()=>{
 const r=root(),t=make(r);try{
 assert.equal(t.root,r);assert.equal(t.loaded.size,0);
 for(const args of [{},{action:'sample'},{action:'resolve_zip',zip:'01001'}])assert.equal((await invoke(t,'clock',args)).ok,true);
 assert.equal(readFileSync(join(r,'config/augment.toml'),'utf8'),'','irrelevant confirmation cannot save');
 assert.equal((await invoke(t,'clock',{action:'save_user_timezone',zip:'01001',timezone:'America/New_York',confirmed:false})).ok,false);
 assert.equal((await invoke(t,'clock',{action:'save_user_timezone',zip:'01001',timezone:'America/New_York',confirmed:true})).ok,true);
 assert.match(readFileSync(join(r,'config/augment.toml'),'utf8'),/America\/New_York/);assert.equal(readFileSync(join(r,'identity/user.md'),'utf8'),'Owner notes');
 const s=new RememberStore(r);await s.save('fixture',[{role:'user',content:'Copper finches'},{role:'user',content:'Actually wrong: finches are amber'},{role:'user',content:'forget m-1'}]);
 for(const args of [{action:'search',query:'Copper'},{action:'more',reference:'m-1'},{action:'all',reference:'c-1'}])assert.equal((await invoke(t,'remember',args)).ok,true);
 assert.equal(s.source('m-1').content,'Copper finches');
 assert.equal((await invoke(t,'remember',{action:'correct',reference:'m-1'})).ok,false);
 t.currentOwnerMessage='m-2';assert.equal((await invoke(t,'remember',{action:'correct',reference:'m-1'})).ok,true);
 assert.equal((await invoke(t,'remember',{action:'forget',reference:'m-1',scope:'source'})).ok,false);
 t.currentOwnerMessage='m-3';const p=await invoke(t,'remember',{action:'forget',reference:'m-1',scope:'source'});assert.equal(p.ok,true);assert.equal(s.source('m-1').content,'Copper finches');
 assert.equal((await invoke(t,'remember',{action:'forget',reference:'m-1',scope:'source',receipt:'bad'})).ok,false);
 assert.equal((await invoke(t,'remember',{action:'forget',reference:'m-1',scope:'source',receipt:(p.data as any).receipt})).ok,true);assert.throws(()=>s.source('m-1'),/deleted/);
 const v=new Vault(r);const e=v.save({title:'Fixture',target:'https://fixture.invalid',username:'synthetic',password:'synthetic-only'},undefined,0);v.close();
 for(const args of [{action:'list'},{action:'query',query:'Fixture'},{action:'get',id:e.id}])assert.equal((await invoke(t,'password-vault',args)).ok,true);
 assert.equal((await invoke(t,'password-vault',{action:'add',title:'Private',target:'https://fixture.invalid'})).ok,false);
 assert.equal((await invoke(t,'password-vault',{action:'update',id:e.id,revision:e.revision})).ok,false);
 assert.equal((await invoke(t,'password-vault',{action:'delete',id:e.id,revision:e.revision+1})).ok,false);
 const check=new Vault(r);assert.equal(check.list().length,1);check.close();
 assert.equal((await invoke(t,'password-vault',{action:'delete',id:e.id,revision:e.revision})).ok,true);
 const after=new Vault(r);assert.equal(after.list().length,0);after.close();
 for(const name of ['clock','remember','password-vault']){const off=new Tools({skills:t.skills,cwd:t.cwd,settings:{[name]:false}});assert.equal((await off.execute(name,{action:name==='clock'?'sample':name==='remember'?'search':'list',query:[]})).ok,false);}
 assert.equal(t.loaded.size,0);
 }finally{rmSync(r,{recursive:true,force:true});}
});
test('real parser and dispatcher: local synthetic A2A and teaching, inactive fields never send or permit',async()=>{
 const r=root(),dest=root();const token='rest-tools-synthetic-token';process.env.AUGMENT_A2A_REST_TOKEN=token;
 const peer=(agent_id:string,url:string)=>({agent_id,url,protocol_version:'1.0',credential_env:'AUGMENT_A2A_REST_TOKEN',inbound_credential_env:'AUGMENT_A2A_REST_TOKEN',channels:['operations']});
 const config:any={enabled:true,inbound_enabled:true,backchatter_enabled:true,agent_id:'Recipient',bind_host:'127.0.0.1',bind_port:9935,incoming_policy:'isolated_while_interactive',max_workers:1,peers:{Sender:peer('Sender','http://127.0.0.1:1/')},channels:{operations:{members:['Sender','Recipient']}}};
 const server=new A2AServer(dest,config,{AUGMENT_A2A_REST_TOKEN:token});const url=await server.listen(0);
 writeFileSync(join(r,'config/a2a.toml'),`enabled=true\ninbound_enabled=false\nbackchatter_enabled=true\nagent_id="Sender"\nbind_host="127.0.0.1"\nbind_port=9935\nincoming_policy="isolated_while_interactive"\nmax_workers=1\n[peers.Recipient]\nagent_id="Recipient"\nurl=${JSON.stringify(url)}\nprotocol_version="1.0"\ncredential_env="AUGMENT_A2A_REST_TOKEN"\nchannels=["operations"]\n[channels.operations]\nmembers=["Sender","Recipient"]\n`);
 const t=make(r);try{
 for(const args of [{action:'inbox'},{action:'peers'},{action:'discover',peer:'Recipient'}]){const result=await invoke(t,'a2a',args);assert.equal(result.ok,true,JSON.stringify({args,result}));}
 assert.equal(server.store.list('Sender').length,0,'inactive send text never creates tasks');
 const input={action:'send',peer:'Recipient',messageId:'fixture-message',channel:'operations',publicText:'@Recipient Multiline public\nSynthetic message\twith Unicode café',text:'Synthetic no-execution task\nMultiline private instructions\tremain valid'};
 const sent=await invoke(t,'a2a',input);assert.equal(sent.ok,true,JSON.stringify(sent));const id=(sent.data as any).taskId;
 assert.equal(server.store.list('Sender').length,1);assert.equal((await invoke(t,'a2a',input)).ok,true);assert.equal(server.store.list('Sender').length,1);
 for(const action of ['get','cancel'])assert.equal((await invoke(t,'a2a',{action,peer:'Recipient',taskId:id})).ok,true);
 for(const args of [{action:'send',peer:'Unknown',messageId:'x',text:'No'},{action:'get',peer:'Recipient',taskId:'foreign'}])assert.equal((await invoke(t,'a2a',args)).ok,false);
 const lesson='# Lesson\nPrerequisites: task_read.\nRead result.txt.\nVerification: read exact bytes.\nTroubleshooting: do not overwrite.\n';createDocument(r,'Lesson.md',lesson);
 const permits=new TeachStore(dest);permits.permit('Sender','fixture-teach',['Lesson.md'],'Read a harmless task file.');permits.close();
 const base={peer:'Recipient',id:'fixture-teach'};
 for(const action of ['inspect','status'])assert.equal((await invoke(t,'teach-agent',{...base,action})).ok,true);
 assert.equal(server.store.list('Sender').length,1,'inspect/status did not admit demonstration');
 const send={...base,action:'send',paths:['Lesson.md'],requirements:{platforms:[],tools:['task_read']}};
 assert.equal((await invoke(t,'teach-agent',send)).ok,true);assert.equal(readDocument(dest,'Lesson.md').content,lesson);assert.equal(server.store.list('Sender').length,2);
 assert.equal((await invoke(t,'teach-agent',send)).ok,true);assert.equal(server.store.list('Sender').length,2,'same ID does not replay demonstration');
 assert.equal((await invoke(t,'teach-agent',{action:'permit',peer:'Recipient',id:'local-permit',paths:['Lesson.md'],demonstration:'Read a harmless file.\nVerify exact bytes.\tNo execution.'})).ok,true);
 assert.equal((await invoke(t,'teach-agent',{action:'permit',peer:'Unknown',id:'denied',paths:['Lesson.md'],demonstration:'Read.'})).ok,false);
 const off=new Tools({skills:t.skills,cwd:t.cwd,settings:{a2a:false}});assert.equal((await off.execute('a2a',{action:'peers'})).ok,false);assert.equal((await off.execute('teach-agent',{action:'permit',peer:'Recipient',id:'disabled',paths:['Lesson.md'],demonstration:'Read.'})).ok,false);
 }finally{await server.close();delete process.env.AUGMENT_A2A_REST_TOKEN;rmSync(r,{recursive:true,force:true});rmSync(dest,{recursive:true,force:true});}
});
