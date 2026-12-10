import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const window:any={};
vm.runInNewContext(await readFile(new URL('../../app/webui/assets/memory-map.js',import.meta.url),'utf8'),{window,performance,document:{addEventListener(){}}});
const {geometry,signals}=window.AugmentMemoryMap;
const points=Array.from({length:600},(_,i)=>({id:String(i),layer:['core','cortex','database'][i%3],date:'synthetic'}));
const graph=geometry(points);
function random(){let x=1234567;return ()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296;};}
test('neural burst, connected branching, independent travel, ramp and bounded steady load',()=>{
 const flow=signals(graph,random());flow.setWorking(true,0);assert.equal(flow.live.length,5);
 assert.ok(new Set(flow.live.map((p:any)=>p.duration)).size>3);assert.ok(new Set(flow.live.map((p:any)=>p.start)).size>3);
 const counts:number[]=[];let prior=0;
 for(let now=0;now<=60000;now+=16){flow.advance(now);assert.ok(flow.live.length<=160);assert.ok(flow.flashes.length<=160);
  for(const p of flow.live){assert.ok(graph.adjacency[p.from].includes(p.to));assert.equal(points[p.from].layer,points[p.to].layer);assert.ok(p.hops<=4);}
  if(now%4000===0){counts.push(flow.stats().spawned-prior);prior=flow.stats().spawned;}}
 assert.ok(counts[5]>counts[1]*2,JSON.stringify(counts));assert.ok(flow.stats().branched>100);assert.ok(flow.stats().arrived>100);
 const spawned=flow.stats().spawned;flow.setWorking(false,60000);flow.advance(60400);assert.equal(flow.stats().spawned,spawned);flow.advance(63000);assert.equal(flow.live.length,0);assert.equal(flow.flashes.length,0);
});
test('completion preserves a short burst; reduced motion, empty topology and suspension remain bounded',()=>{
 const flow=signals(graph,random());flow.setWorking(true,0);flow.setWorking(false,1);flow.advance(200);assert.ok(flow.live.length>0);assert.equal(flow.stats().spawned,5);flow.advance(3000);assert.equal(flow.live.length,0);assert.equal(flow.flashes.length,0);
 flow.setWorking(true,3100);flow.advance(3150,true);assert.equal(flow.live.length,0);assert.equal(flow.flashes.length,0);flow.reset();assert.equal(flow.live.length,0);
 const empty=signals(geometry([{id:'alone',layer:'core'}]));empty.setWorking(true,0);empty.advance(100000);assert.equal(empty.stats().spawned,0);
});
test('inventory revisions preserve work age and remap only existing connected paths',()=>{
 const flow=signals(graph,random());flow.setWorking(true,0);for(let now=0;now<20000;now+=16)flow.advance(now);
 const age=flow.stats().workAge,spawned=flow.stats().spawned,next=geometry([...points].reverse());flow.replace(next);
 assert.equal(flow.stats().spawned,spawned);assert.ok(flow.stats().workAge>=age);
 for(const p of flow.live)assert.ok(next.adjacency[p.from].includes(p.to));
 flow.replace(geometry([]));assert.equal(flow.live.length,0);assert.equal(flow.flashes.length,0);
});
test('firing is elapsed-time driven, not frame-dependent or unbounded after a stall',()=>{
 const run=(step:number)=>{const flow=signals(graph,random());flow.setWorking(true,0);for(let now=0;now<30000;now+=step)flow.advance(now);return flow.stats().spawned;};
 const slow=run(33),fast=run(8);assert.ok(fast/slow<1.6&&fast/slow>.6,`${slow} versus ${fast}`);
 const flow=signals(graph,random());flow.setWorking(true,0);flow.advance(3600000);assert.ok(flow.live.length<20);assert.ok(flow.stats().spawned<20);
});
