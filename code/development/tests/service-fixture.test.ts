import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {connect} from 'node:net';
import {createServer} from 'node:http';
import {waitFor,stopChild} from './service-fixture.ts';

test('injected readiness failure reports last cause/stderr and reaps only its owned child/listener',{timeout:4000},async()=>{
 const child=spawn(process.execPath,['--input-type=module','-e',`import {createServer} from 'node:net';process.on('SIGTERM',()=>{});const s=createServer();s.listen(0,'127.0.0.1',()=>{console.error('injected provider startup failure');console.log(s.address().port);});`],{stdio:['ignore','pipe','pipe']});
 let stderr='';child.stderr.on('data',b=>stderr+=b);let port=0;
 try{
  port=Number(String((await once(child.stdout,'data'))[0]).trim());assert.ok(port>0);
  await assert.rejects(waitFor(async()=>{throw Error('injected readiness cause');},()=>false,{timeout:50,interval:5,diagnostics:()=>stderr}),/injected readiness cause[\s\S]*injected provider startup failure/);
  await assert.rejects(stopChild(child,50),/failed to drain/);assert.equal(child.signalCode,'SIGKILL');
  await new Promise<void>((resolve,reject)=>{const socket=connect(port,'127.0.0.1');socket.on('connect',()=>{socket.destroy();reject(Error('owned listener survived failure cleanup'));});socket.on('error',()=>{socket.destroy();resolve();});});
 }finally{await stopChild(child);}
});

test('readiness deadline aborts an actual hung owned HTTP read without leaving a request behind',{timeout:2000},async()=>{
 const server=createServer(()=>{});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));let aborted=false;
 try{
  const base='http://127.0.0.1:'+(server.address() as any).port;
  await assert.rejects(waitFor(async signal=>{assert.ok(signal,'read must receive an abort deadline');try{return await fetch(base,{signal});}catch(error){aborted=signal.aborted;throw error;}},()=>false,{timeout:100,interval:5}),/readiness timed out/);
  assert.equal(aborted,true,'the owned fetch must finish by cancellation, not an abandoned promise race');
 }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});

test('successful child stop clears its losing deadline timer',{timeout:2000},async()=>{
 const child=spawn(process.execPath,['-e','console.log("ready");setInterval(()=>{},1000)'],{stdio:['ignore','pipe','pipe']});
 await once(child.stdout,'data');const before=process.getActiveResourcesInfo().filter(v=>v==='Timeout').length;
 await stopChild(child,12000);assert.notEqual(child.signalCode,null);
 assert.ok(process.getActiveResourcesInfo().filter(v=>v==='Timeout').length<=before,'stop left its twelve-second safety timer alive');
});
