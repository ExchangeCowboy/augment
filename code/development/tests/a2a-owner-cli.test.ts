import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { a2aFixture } from "./a2a-fixture.ts";
import { SessionGate } from "../../app/a2a-session-gate.ts";
const cli=fileURLToPath(new URL("../../app/cli.ts",import.meta.url));
test("real CLI refuses competing inbound work before provider initialization",()=>{
 const f=a2aFixture(),gate=new SessionGate(f.roots[0]);
 try {assert.equal(gate.claimWorker(),true);const result=spawnSync(process.execPath,[cli,"--demo"],{env:{...process.env,AUGMENT_DATA_DIR:f.roots[0]},encoding:"utf8",timeout:15000});assert.equal(result.status,1);assert.match(result.stderr,/inbound.*active|uncertain/i);}
 finally{gate.releaseWorker();gate.close();f.cleanup();}
});
test("actual avatar-stdio owner queues inbound until clean exit",async()=>{
 const f=a2aFixture(),gate=new SessionGate(f.roots[0]);const child=spawn(process.execPath,[cli,"--demo","--avatar-stdio"],{env:{...process.env,AUGMENT_DATA_DIR:f.roots[0]},stdio:["pipe","pipe","pipe"]});let output="",error="";child.stdout.on("data",b=>{output+=b;});child.stderr.on("data",b=>{error+=b;});
 try {await Promise.race([new Promise<void>((resolve,reject)=>{const watch=setInterval(()=>{if(output.includes('"ready"')){clearInterval(watch);resolve();}else if(child.exitCode!==null){clearInterval(watch);reject(new Error(error));}},20);setTimeout(()=>{clearInterval(watch);reject(new Error("CLI readiness timeout"));},10000).unref();}),once(child,"exit").then(()=>{throw new Error("Early exit: "+error);})]);
 assert.equal(gate.claimWorker(),false);const exit=once(child,"exit");child.stdin.end();await exit;assert.equal(gate.claimWorker(),true);gate.releaseWorker();
 }finally {if(child.exitCode===null){child.kill();await once(child,"exit");}gate.close();f.cleanup();}
});
