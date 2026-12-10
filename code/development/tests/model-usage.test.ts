import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CodexProvider} from '../../app/providers/codex.ts';
import {correctedAction,InvalidActionResponse} from '../../app/providers/protocol.ts';
import {meteredProvider,usageSummary,type RunUsage} from '../../app/usage.ts';
import {sessionStatus} from '../../app/console-dock.ts';

test('configured Codex model reaches real adapter thread requests in all modes; default remains unspecified',async()=>{
 for(const model of ['catalog/exact',undefined]){
  const provider=new CodexProvider({executable:process.execPath,model,harness:'{{instructions}}{{tools}}{{conversation}}',compactionHarness:'{{instructions}}{{tools}}{{conversation}}',dreamHarness:'{{instructions}}{{tools}}{{conversation}}'});
  provider.ready=async()=>{};
  const requests:any[]=[];
  const server:any={closed:false,request:async(method:string,params:any)=>{
   requests.push({method,params});
   if(method==='thread/start')return {thread:{id:'thread'}};
   if(method==='turn/start')queueMicrotask(()=>{server.onNotification('item/completed',{threadId:'thread',item:{type:'agentMessage',text:JSON.stringify({kind:'reply',message:'done'})}});server.onNotification('thread/tokenUsage/updated',{threadId:'thread',tokenUsage:{last:{inputTokens:120,cachedInputTokens:80,outputTokens:9}}});server.onNotification('turn/completed',{threadId:'thread',turn:{status:'completed'}});});
   return {};
  }};provider.server=server;
  const run:RunUsage={startedAt:'fixture',elapsedMs:0,failed:false,calls:[]};const metered=meteredProvider(provider,run);
  for(const mode of [undefined,'compaction','dream'] as const)await metered.next({instructions:'all instructions retained',history:[{role:'user',content:'fixture'}],tools:[],mode});
  for(const r of requests.filter(r=>r.method==='thread/start'))assert.equal(r.params.model,model);
  assert.equal(requests.filter(r=>r.method==='turn/start').length,3);assert.match(usageSummary([run]),/input 120, cached 80, uncached 40, output 9/);
 }
});
test('review mode remains memory usage rather than an owner decision',async()=>{
 const run:RunUsage={startedAt:'fixture',elapsedMs:0,failed:false,calls:[]};const provider=meteredProvider({async next(){return {kind:'reply',message:'{"changes":[]}'};}},run);
 await provider.next({mode:'skill-review',instructions:'Synthetic review',history:[],tools:[]});assert.equal(run.calls[0].mode,'memory');assert.equal(run.calls[0].failed,false);
});
test('unknown retry usage never advertises stale earlier totals',async()=>{
 let count=0,last:any;await assert.rejects(correctedAction({instructions:'',history:[],tools:[],onUsage:u=>last=u},async input=>{if(!count++){input.onUsage?.({input:100,cachedInput:40,output:5});throw new InvalidActionResponse();}throw Error('transport failed');}),/transport failed/);
 assert.deepEqual(last,{input:null,cachedInput:null,output:null});
 assert.match(usageSummary([{startedAt:'fixture',elapsedMs:0,failed:true,calls:[{...last,mode:'decision',elapsedMs:0,failed:true}]}]),/uncached unknown/);
});
test('dock identifies configured model without dropping prefix or inventing auto backend',()=>{
 assert.match(sessionStatus('gpt-example-fixture',[],140),/gpt-example-fixture/);
 assert.match(sessionStatus('Codex default',[],140),/Codex default/);
 assert.doesNotMatch(sessionStatus('Codex default',[],140),/auto/);
});
