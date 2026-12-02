import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
const product=resolve(process.env.AUGMENT_VAULT_PRODUCT??new URL('../../',import.meta.url).pathname);
const {privateInput,redactPrivate}=await import(pathToFileURL(join(product,'app/process-input.ts')).href);
test('private input is one-shot, ordered and bound to its own stream; split prompts work',()=>{
 const a=new PassThrough(),b=new PassThrough();let received='',other='';a.on('data',c=>received+=c);b.on('data',c=>other+=c);
 const input=privateInput(a,[{value:'first',prompt:{stream:'stderr',text:'Password:'}},{value:'second',prompt:{stream:'stdout',text:'Again:'}}]);
 input.observe('stdout',Buffer.from('Password:'));assert.equal(received,'');
 input.observe('stderr',Buffer.from('Pass'));input.observe('stderr',Buffer.from('word:'));assert.equal(received,'first\n');
 input.observe('stderr',Buffer.from('Password:Again:'));assert.equal(received,'first\n');
 input.observe('stdout',Buffer.from('Again:'));assert.equal(received,'first\nsecond\n');
 input.observe('stdout',Buffer.from('Again:'));assert.equal(received,'first\nsecond\n');assert.equal(other,'');assert.equal(a.writableEnded,true);
});
test('cancelled binding cannot write; immediate input ends only its bound stdin',()=>{
 const a=new PassThrough();let received='';a.on('data',c=>received+=c);const input=privateInput(a,[{value:'hidden',prompt:{stream:'stderr',text:'prompt'}}]);input.stop();input.observe('stderr',Buffer.from('prompt'));assert.equal(received,'');
 const b=new PassThrough();b.on('data',c=>received+=c);privateInput(b,[{value:'once'}]);assert.equal(received,'once\n');assert.equal(b.writableEnded,true);
});
test('redacts raw and common encoded reflection across the full buffer',()=>{
 const s='synthetic/!very-private';const raw=[s,Buffer.from(s).toString('base64'),Buffer.from(s).toString('hex'),encodeURIComponent(s)].join(' ');assert.equal(redactPrivate(raw,[s]),'[redacted] [redacted] [redacted] [redacted]');
});
test('UTF-8 split prompt and large chunks match; unobserved prompt submits nothing',()=>{
 const a=new PassThrough();let received='';a.on('data',c=>received+=c);const input=privateInput(a,[{value:'one',prompt:{stream:'stderr',text:'密碼:'}}]);
 const prompt=Buffer.from('密碼:');input.observe('stderr',prompt.subarray(0,1));input.observe('stderr',Buffer.concat([prompt.subarray(1),Buffer.alloc(10000,32)]));assert.equal(received,'one\n');assert.equal(input.submitted,1);
 const b=new PassThrough(),waiting=privateInput(b,[{value:'two',prompt:{stream:'stdout',text:'never'}}]);assert.equal(waiting.submitted,0);waiting.stop();
});
test('spawn failure settles before late close and never reopens a released credential binding',async()=>{
 const {runProcess}=await import(pathToFileURL(join(product,'app/process.ts')).href);let released=false;
 await assert.rejects(runProcess('/nonexistent-augment-private-fixture',[],{cwd:process.cwd(),privateInput:[{value:'synthetic-private'}],inputValid:()=>{if(released)throw Error('released binding accessed');return true;}}),/Private-input process launch failed/);
 released=true;await new Promise(r=>setTimeout(r,100));
});
