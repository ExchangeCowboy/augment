import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {setTimeout as sleep} from 'node:timers/promises';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {stringify} from 'smol-toml';
import {HttpProvider} from '../../app/providers/http.ts';
import {CodexProvider} from '../../app/providers/codex.ts';
import {CodexServer} from '../../app/providers/codex-server.ts';
import {initializeData} from '../../app/paths.ts';
import {parseConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {turnFailureMessage} from '../../app/providers/failure.ts';

test('Codex RPC timeout preserves safe timeout cause and kills its offline child',async()=>{
 const connection=new CodexServer(process.execPath,['-e','process.stdin.resume()'],tmpdir(),{...process.env});
 try{await assert.rejects(connection.request('initialize',{},100),error=>{assert.match(turnFailureMessage(error),/timed out/i);return true;});}finally{connection.close();await connection.stopped;}
});
test('Codex rejection preserves a safe cause without provider payload',async()=>{
 const script=`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);process.stdout.write(JSON.stringify({id:m.id,error:{message:'private fixture payload'}})+'\\n');});`;
 const connection=new CodexServer(process.execPath,['-e',script],tmpdir(),{...process.env});
 try{await assert.rejects(connection.request('thread/start',{},1000),error=>{const message=turnFailureMessage(error);assert.match(message,/rejected/i);assert.doesNotMatch(message,/private fixture/);return true;});}finally{connection.close();await connection.stopped;}
});
test('unexpected exceptions never expose private fixture text',()=>{
 assert.doesNotMatch(turnFailureMessage(Error('private fixture payload Bearer fixture-secret')),/private fixture|fixture-secret|Bearer/);
});
const harness='{{instructions}}\n{{tools}}\n{{conversation}}';
const input={instructions:'Offline fixture',history:[],tools:[]};
const response=JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({action:{kind:'reply',message:'Offline completion'}})}}]});
async function transport(fn:(req:any,res:any)=>void){const server=createServer(fn);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${(server.address() as any).port}`;return {server,url,async close(){server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}};}
function provider(url:string){return new HttpProvider({type:'openai-compatible',model:'fixture',base_url:url},{harness,compactionHarness:harness,dreamHarness:harness});}

test('HTTP ordinary generation survives former deadline and retains owner cancellation',async t=>{
 const timeout=AbortSignal.timeout.bind(AbortSignal);t.mock.method(AbortSignal,'timeout',(ms:number)=>timeout(ms===120_000?5:ms));
 let calls=0;const f=await transport((_req,res)=>{calls++;void sleep(40).then(()=>res.end(response));});
 try{assert.deepEqual(await provider(f.url).next(input),{kind:'reply',message:'Offline completion'});assert.equal(calls,1);
 const cancel=new AbortController();const pending=provider(f.url).next({...input,signal:cancel.signal});for(let i=0;i<100&&calls<2;i++)await sleep(2);cancel.abort();await assert.rejects(pending);assert.equal(calls,2);
 }finally{await f.close();}
});

test('HTTP explicit job timeout is enforced without replay before headers and during body',async()=>{
 for(const body of [false,true]){let calls=0;const f=await transport((_req,res)=>{calls++;if(body){res.writeHead(200,{'Content-Type':'application/json'});res.write('{');}});
 try{await assert.rejects(provider(f.url).next({...input,mode:'dream',timeoutMs:150}),/timed out/i);assert.equal(calls,1);}finally{await f.close();}}
});

test('Codex generation survives former deadline; handshake remains bounded and Stop interrupts',async t=>{
 const original=setTimeout;t.mock.method(globalThis,'setTimeout',((fn:any,ms:number,...args:any[])=>original(fn,ms===120_000&&String(fn).includes('Codex model request')?15:ms,...args)) as any);
 const script=`const rl=require('node:readline').createInterface({input:process.stdin});const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');rl.on('line',line=>{const m=JSON.parse(line);if(m.method==='thread/start')send({id:m.id,result:{thread:{id:'fixture'}}});else if(m.method==='turn/start'){send({id:m.id,result:{}});setTimeout(()=>{send({method:'item/completed',params:{threadId:'fixture',item:{type:'agentMessage',text:JSON.stringify({action:{kind:'reply',message:'Offline completion'}})}}});send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'completed'}}});},60);}else send({id:m.id,result:{}});});`;
 class Offline extends CodexProvider{override async ready(){}}
 const make=()=>{const p=new Offline({harness,executable:process.execPath});p.server=new CodexServer(process.execPath,['-e',script],tmpdir(),{...process.env});return p;};
 const p=make();try{assert.deepEqual(await p.next(input),{kind:'reply',message:'Offline completion'});}finally{await p.close();}
 const stopped=make(),cancel=new AbortController();try{const pending=stopped.next({...input,signal:cancel.signal});await sleep(10);cancel.abort();await assert.rejects(pending,/interrupt/i);}finally{await stopped.close();}
});

test('WebUI preserves safe failure cause across actual HTTP headers/body/parse failures without replay',async t=>{
 const timeout=AbortSignal.timeout.bind(AbortSignal);t.mock.method(AbortSignal,'timeout',(ms:number)=>timeout(ms===120_000?30:ms));
 const root=resolve(import.meta.dirname,'../..'),dataRoot=await mkdtemp(join(tmpdir(),'turn-failure-'));let web:any,calls=0,kind='timeout';
 const f=await transport((_req,res)=>{calls++;if(kind==='timeout'||kind==='body-timeout'||kind==='hang'){if(kind==='body-timeout'){res.writeHead(200);res.write('{');}return;}if(kind==='repetition'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({choices:[{delta:{content:'private fixture '+'.*'.repeat(5000)}}]})+'\n\n');return;}if(kind==='network'){res.destroy();return;}if(kind==='status'){res.writeHead(503);res.end('private fixture payload');return;}if(kind==='invalid'){res.end('private fixture payload');return;}res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'private fixture payload'}}]}));});
 try{await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/webui.toml'),'bind="127.0.0.1"\n');
 const config=parseConfig({onboarding:{first_run:false},tools:{clock:false,a2a:false,cortex:false}});await writeFile(join(dataRoot,'config/augment.toml'),stringify(config as any));
 web=await startWebUI({root,dataRoot,config,port:0,providerFactory:()=>{const p=provider(f.url);return {next:(value:any)=>p.next({...value,timeoutMs:kind.includes('timeout')?150:5000}),close:()=>p.close()};}});
 const password=(await readFile(web.passwordFile,'utf8')).trim();const login=await fetch(web.url+'/api/login',{method:'POST',headers:{Origin:web.url,'Content-Type':'application/json'},body:JSON.stringify({password})});const cookie=login.headers.get('set-cookie')!.split(';')[0];
 const post=(path:string,value:any)=>fetch(web.url+path,{method:'POST',headers:{Cookie:cookie,Origin:web.url,'Content-Type':'application/json'},body:JSON.stringify(value)});
 for(const [scenario,expected] of [['repetition',/repetitive/i],['timeout',/timed out/i],['body-timeout',/timed out/i],['network',/connection/i],['status',/HTTP 503/],['invalid',/invalid.*response/i],['action',/invalid.*response/i]] as const){kind=scenario;const before=calls;const session=await(await post('/api/sessions',{title:'Failure fixture'})).json();assert.equal((await post(`/api/sessions/${session.id}/turn`,{message:'Offline fixture'})).status,202);let done:any;
 for(let i=0;i<200;i++){done=await(await fetch(web.url+`/api/sessions/${session.id}`,{headers:{Cookie:cookie}})).json();if(!done.busy)break;await sleep(10);}assert.equal(done.busy,false);assert.match(done.error,expected);assert.match(done.error,/completed actions are not undone/i);assert.match(done.error,/inspect.*before retrying/i);assert.doesNotMatch(done.error,/private fixture|127\.0\.0\.1|\/home\/|Bearer|setup/i);assert.equal(calls-before,scenario==='action'?3:1);assert.equal(done.history.filter((e:any)=>e.role==='user').length,1);
 }
 for(const operation of ['interrupt','shutdown']){kind='hang';const before=calls;const session=await(await post('/api/sessions',{title:'Cancellation fixture'})).json();await post(`/api/sessions/${session.id}/turn`,{message:'Offline fixture'});for(let i=0;i<200&&calls===before;i++)await sleep(5);assert.equal(calls,before+1);
 if(operation==='shutdown'){await web.close();const saved=JSON.parse(await readFile(join(dataRoot,'memory/webui',session.id+'.json'),'utf8'));assert.equal(saved.busy,false);assert.match(saved.error,/interrupted/i);}
 else {await post(`/api/sessions/${session.id}/interrupt`,{});let done:any;for(let i=0;i<200;i++){done=await(await fetch(web.url+`/api/sessions/${session.id}`,{headers:{Cookie:cookie}})).json();if(!done.busy)break;await sleep(5);}assert.equal(done.busy,false);assert.match(done.error,/interrupted/i);}assert.equal(calls,before+1);
 }
 }finally{await web?.close();await f.close();await rm(dataRoot,{recursive:true,force:true});}
});
