import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {actionFields,selectActionFields} from '../../app/action-fields.ts';
import {parseAction} from '../../app/providers/protocol.ts';
const specs=['clock','remember','a2a','teach-agent','password-vault'].map(mod=>JSON.parse(readFileSync(new URL(`../../mods/${mod}/tools/${mod==='password-vault'?'vault':mod}/tool.json`,import.meta.url),'utf8')));
for(const [name,args,inactive] of [
 ['clock',{action:'resolve_zip',zip:'01001'},{timezone:{bad:true},confirmed:[]}],
 ['remember',{action:'search',query:'test'},{reference:[],receipt:{bad:true},reverse:false}],
 ['a2a',{action:'peers'},{peer:[],messageId:42,text:{bad:true},limit:'wrong'}],
 ['teach-agent',{action:'inspect',peer:'fixture',id:'fixture-id'},{paths:false,demonstration:[],requirements:42}],
 ['vault',{action:'list'},{id:[],revision:'wrong',private_input:{bad:true}}],
] as const){
 test(name+' provider selects action before inactive field validation',()=>{
 const spec=specs.find(s=>s.name===name)!;
 const wire=(args:unknown)=>JSON.stringify({action:{kind:'tool',tool:name,arguments:args}});
 const parsed=parseAction(wire({...args,...inactive}),[spec]);
 assert.equal(parsed.kind,'tool');if(parsed.kind==='tool')assert.deepEqual(parsed.arguments,args);
 assert.throws(()=>parseAction(wire({...args,unknown:true}),[spec]));
 assert.throws(()=>parseAction(wire({...args,action:'not-an-action'}),[spec]));
 assert.throws(()=>parseAction(wire({...args,action:42}),[spec]));
 });
}
test('every action selector covers exactly declared fields, ignores all inactive JSON value types and never mutates input',()=>{
 for(const spec of specs){
 const map=actionFields[spec.name],keys=['action',...new Set(Object.values(map).flat())].filter(key=>spec.name!=='vault'||Object.hasOwn(spec.parameters.properties,key));assert.deepEqual(keys.sort(),Object.keys(spec.parameters.properties).sort());
 if(spec.parameters.properties.action.enum)assert.deepEqual(Object.keys(map).sort(),[...spec.parameters.properties.action.enum].sort());
 for(const [action,active]of Object.entries(map))for(const value of [null,false,42,'populated',[],{nested:'wrong'}]){
 const args={action,...Object.fromEntries(keys.filter(k=>k!=='action'&&!active.includes(k)).map(k=>[k,value]))};const before=JSON.stringify(args);assert.deepEqual(selectActionFields(spec.name,args),{action});assert.equal(JSON.stringify(args),before);
 }
 }
 assert.deepEqual(selectActionFields('clock',{}),{action:'sample'});
});
test('active arguments retain type checks and teach peer/id requirements',()=>{
 for(const [tool,args]of [['clock',{action:'resolve_zip',zip:42}],['remember',{action:'search',query:[]}],['a2a',{action:'inbox',limit:'wrong'}],['teach-agent',{action:'inspect',peer:42,id:'fixture'}],['teach-agent',{action:'status',peer:'fixture'}],['vault',{action:'get',id:42}] ] as const){assert.throws(()=>parseAction(JSON.stringify({action:{kind:'tool',tool,arguments:args}}),specs));}
});
