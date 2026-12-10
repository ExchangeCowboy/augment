import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {HttpProvider} from '../../app/providers/http.ts';
import {turnFailureMessage} from '../../app/providers/failure.ts';
import {safeDiagnosticError} from '../../app/diagnostics.ts';
const input={instructions:'Synthetic fixture',history:[],tools:[]};
test('valid small answer survives more than 2MB of SSE framing and reasoning overhead',async()=>{
 const message=Array.from({length:40000},(_,i)=>String.fromCharCode(33+(i*17+i*i)%90)).join('');
 const answer=JSON.stringify({action:{kind:'reply',message}});
 let wire=0;
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});
  for(const char of answer){const frame='data: '+JSON.stringify({id:'synthetic-completion',object:'chat.completion.chunk',choices:[{index:0,delta:{content:char},finish_reason:null}]})+'\n\n';wire+=Buffer.byteLength(frame);res.write(frame);}
  event(res,{choices:[{delta:{},finish_reason:'stop'}]});res.end('data: [DONE]\n\n');
 },async(p,calls)=>{assert.deepEqual(await p.next({...input,timeoutMs:10000}),{kind:'reply',message});assert.ok(wire>2_000_000);assert.equal(calls(),1);});
});
test('oversized decoded action still cancels without replay',async()=>{
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});for(let i=0;i<2200;i++)event(res,{choices:[{delta:{content:JSON.stringify({n:i,value:'x'.repeat(980)})}}]});},async(p,calls)=>{await assert.rejects(p.next({...input,timeoutMs:10000}),e=>{assert.equal((e as any).kind,'response-limit');assert.equal((safeDiagnosticError(e) as any).limitBoundary,'answer');assert.match(turnFailureMessage(e),/answer/);return true;});assert.equal(calls(),1);});
});
test('nonstreamed body limit reports a safe body boundary without replay',async()=>{
 await fixture(res=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'x'.repeat(2_000_001)}}]}));},async(p,calls)=>{await assert.rejects(p.next({...input,timeoutMs:10000}),e=>{assert.equal((e as any).kind,'response-limit');assert.equal(safeDiagnosticError(e).limitBoundary,'body');assert.match(turnFailureMessage(e),/body/);return true;});assert.equal(calls(),1);});
});
for(const limit of ['frame','reasoning','wire'])test(`HTTP stream retains independent ${limit} budget without replay`,async()=>{
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});
  if(limit==='frame')res.write('data: '+ ' '.repeat(2_000_001));
  if(limit==='reasoning')for(let n=0;n<2001;n++)event(res,{choices:[{delta:{reasoning_content:'r'.repeat(1000)}}]});
  if(limit==='wire'){const block=(':'+ '.'.repeat(1020)+'\n\n').repeat(256);for(let n=0;n<245;n++)res.write(block);}
 },async(p,calls)=>{await assert.rejects(p.next({...input,timeoutMs:10000}),e=>{assert.equal((e as any).kind,'response-limit');assert.equal((safeDiagnosticError(e) as any).limitBoundary,limit);assert.match(turnFailureMessage(e),new RegExp(limit));assert.match(turnFailureMessage(e),/No automatic replay/);return true;});assert.equal(calls(),1);});
});
test('HTTP streaming requests final usage and records the usage-only terminal event',async()=>{
 let received:any;
 const server=createServer((req,res)=>{let body='';req.on('data',c=>{body+=c;});req.on('end',()=>{received=JSON.parse(body);res.writeHead(200,{'Content-Type':'text/event-stream'});event(res,{choices:[{delta:{content:JSON.stringify({action:{kind:'reply',message:'Usage retained'}})},finish_reason:'stop'}]});if(received.stream_options?.include_usage)event(res,{choices:[],usage:{prompt_tokens:30,completion_tokens:7,prompt_tokens_details:{cached_tokens:12}}});res.end('data: [DONE]\n\n');});});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 const p=new HttpProvider({type:'openai-compatible',model:'fixture',base_url:`http://127.0.0.1:${(server.address() as any).port}`},{harness:'{{instructions}} {{conversation}} {{tools}}',compactionHarness:'{{conversation}}'});
 try{let usage:any;assert.equal((await p.next({...input,onUsage:u=>{usage=u;}})).kind,'reply');assert.equal(received.stream,true);assert.deepEqual(received.stream_options,{include_usage:true});assert.deepEqual(usage,{input:30,output:7,cachedInput:12});}finally{await p.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
async function fixture(run:(res:any)=>void,check:(p:HttpProvider,calls:()=>number)=>Promise<void>){let calls=0;const server=createServer((req,res)=>{calls++;req.resume();req.on('end',()=>run(res));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const p=new HttpProvider({type:'openai-compatible',model:'fixture',base_url:`http://127.0.0.1:${(server.address() as any).port}`},{harness:'{{instructions}} {{conversation}} {{tools}}',compactionHarness:'{{conversation}}'});try{await check(p,()=>calls);}finally{await p.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}}
function event(res:any,value:any){res.write('data: '+JSON.stringify(value)+'\r\n\r\n');}
for(const scenario of ['truncated','refused','cancelled','deadline'] as const)test(`HTTP streaming ${scenario} fails closed without replay`,async()=>{
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});event(res,{choices:[{delta:{content:JSON.stringify({action:{kind:'reply',message:'Synthetic response'}}),...(scenario==='refused'?{refusal:'private fixture text'}:{})},finish_reason:'stop'}]});if(scenario==='truncated')res.end();if(scenario==='refused')res.end('data: [DONE]\n\n');},async(p,calls)=>{const controller=new AbortController();const timer=scenario==='cancelled'?setTimeout(()=>controller.abort(),50):undefined;try{await assert.rejects(p.next({...input,signal:controller.signal,timeoutMs:100}),e=>{const message=turnFailureMessage(e);assert.match(message,scenario==='cancelled'?/interrupted/i:scenario==='deadline'?/timed out/i:/invalid/i);assert.doesNotMatch(message,/private fixture/);return true;});assert.equal(calls(),1);}finally{clearTimeout(timer);}});
});

test('HTTP adapter stops synthetic historical repetitive tool query before completion without replay',async()=>{
 let disconnected=false;
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.on('close',()=>{disconnected=true;});event(res,{choices:[{delta:{content:'{"action":{"kind":"tool","tool":"cortex","arguments":{"action":"search","query":"'}}]});for(let i=0;i<100;i++)event(res,{choices:[{delta:{content:'.*'.repeat(50)}}]});},async(p,calls)=>{await assert.rejects(p.next({...input,timeoutMs:1000}),e=>{assert.match(turnFailureMessage(e),/repetitive/i);assert.match(turnFailureMessage(e),/no automatic replay/i);return true;});assert.equal(calls(),1);for(let i=0;i<100&&!disconnected;i++)await new Promise(r=>setTimeout(r,5));assert.equal(disconnected,true);});
});
test('HTTP stream terminal event completes without waiting for connection EOF',async()=>{
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});event(res,{choices:[{delta:{content:JSON.stringify({action:{kind:'reply',message:'Terminal event'}})},finish_reason:'stop'}]});res.write('data: [DONE]\n\n');},async p=>{assert.deepEqual(await p.next({...input,timeoutMs:300}),{kind:'reply',message:'Terminal event'});});
});

test('HTTP streaming normal completion handles split frames Unicode usage and reasoning independently',async()=>{
 await fixture(res=>{res.writeHead(200,{'Content-Type':'text/event-stream'});event(res,{choices:[{delta:{reasoning_content:'.*'.repeat(5000)}}]});const content=JSON.stringify({action:{kind:'reply',message:'Healthy 🌱'}});for(const c of content){const frame='data: '+JSON.stringify({choices:[{delta:{content:c}}]})+'\n\n';res.write(frame.slice(0,7));res.write(frame.slice(7));}event(res,{choices:[{delta:{},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:40}});res.end('data: [DONE]\n\n');},async(p,calls)=>{let usage:any;assert.deepEqual(await p.next({...input,onUsage:u=>{usage=u;}}),{kind:'reply',message:'Healthy 🌱'});assert.equal(usage.output,40);assert.equal(calls(),1);});
});
