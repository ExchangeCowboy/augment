import test from 'node:test';
import assert from 'node:assert/strict';
import * as usage from '../../app/usage.ts';
test('conversation usage projects native calls without treating absent or partial counters as zero or context occupancy',()=>{
 const project=(usage as any).conversationUsage;assert.equal(typeof project,'function');const run=(input:number|null,cachedInput:number|null,output:number|null)=>({startedAt:'2026-01-01T00:00:00Z',elapsedMs:1,failed:false,calls:[{mode:'decision',elapsedMs:1,failed:false,input,cachedInput,output}]});
 assert.deepEqual(project([]),{lastTurn:{input:null,cachedInput:null,output:null},conversation:{input:null,cachedInput:null,output:null},inFlight:false});assert.deepEqual(project([run(100,30,20),run(200,50,40)]),{lastTurn:{input:200,cachedInput:50,output:40},conversation:{input:300,cachedInput:80,output:60},inFlight:false});const busy=project([run(100,30,20),run(null,null,null)],true);assert.equal(busy.lastTurn.input,100);assert.equal(busy.conversation.input,null);assert.equal(busy.inFlight,true);const partial=project([run(100,30,20),run(null,0,10)]);assert.equal(partial.conversation.input,null);assert.equal(partial.conversation.output,30);assert.equal(partial.lastTurn.cachedInput,0);assert.equal(project([run(Number.MAX_SAFE_INTEGER,0,0),run(1,0,1)]).conversation.input,null);assert(!Object.hasOwn(busy,'context'));
});

test('recent context samples are bounded, retain their units, and do not invent historical counts',()=>{
 const historical:usage.RunUsage={startedAt:'2026-01-01T00:00:00Z',elapsedMs:1,failed:false,calls:[]};
 const samples=usage.contextSamples([...Array(38).fill(historical),{...historical,window:{characters:1200,compactAt:64000}}]);
 assert.equal(samples.length,32);
 assert.deepEqual(samples[0],{turn:8,characters:null,compactAt:null,input:null,output:null});
 assert.deepEqual(samples.at(-1),{turn:39,characters:1200,compactAt:64000,input:null,output:null});
});
