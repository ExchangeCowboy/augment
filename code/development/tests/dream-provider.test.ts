import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {CodexProvider} from '../../app/providers/codex.ts';
import {CodexServer} from '../../app/providers/codex-server.ts';
import {HttpProvider} from '../../app/providers/http.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {MemoryStack} from '../../mods/remember/stack.ts';
import {dreamMemory,DREAM_TOOLS} from '../../mods/dream/tools/dream/dream.ts';
import {actionSchema} from '../../app/providers/protocol.ts';
const harness='{{instructions}}\n{{tools}}\n{{conversation}}';
const actions=[{action:{kind:'tool',tool:'dream-write',arguments:{view:'unfinished',revision:0,content:'Check cold storage because summer heat spoils apples.',sources:['m-1']}}},{action:{kind:'tool',tool:'dream-finish',arguments:{reflection:'Saved the reason and outstanding check; actual retrieval quality has not been measured.',next:'',status:'complete'}}}];
async function fixture(fn:(tools:Tools,stack:MemoryStack)=>Promise<void>){const root=await mkdtemp(join(tmpdir(),'dream-provider-'));try{await mkdir(join(root,'config'),{recursive:true});await writeFile(join(root,'config/mods.toml'),'[mods]\nremember=true\ndream=true\n');const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:root});const store=new RememberStore(root);await store.save('s',[{role:'user',content:'Check cold storage because summer heat spoils apples.'},{role:'assistant',content:'That is the reason.'}]);await fn(tools,new MemoryStack(store));}finally{await rm(root,{recursive:true,force:true});}}
test('native Dream loop executes HTTP structured tool actions through actual offline transport and parser',()=>fixture(async(tools,stack)=>{
 let requests=0;const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;const input=JSON.parse(body);assert.ok(input.response_format.json_schema.schema.properties.action);assert.match(input.messages[0].content,/That is the reason/);res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(actions[requests++])}}]}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 try{const address=server.address() as any;const provider=new HttpProvider({type:'openai-compatible',model:'fixture',base_url:`http://127.0.0.1:${address.port}`},{harness,dreamHarness:harness,compactionHarness:harness});await dreamMemory({tools,provider,guidance:'Fixture'});assert.equal(requests,2);assert.match(stack.read('unfinished').content,/because summer heat/);assert.equal(stack.pending().length,0);}finally{await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));}
}));
test('native Dream loop executes Codex structured actions through real offline app-server RPC and parser',()=>fixture(async(tools,stack)=>{
 const script=`const readline=require('node:readline');const actions=${JSON.stringify(actions)};let n=0;const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='thread/start')send({id:m.id,result:{thread:{id:'fixture'}}});else if(m.method==='turn/start'){if(!m.params.outputSchema.properties.action)process.exit(9);send({id:m.id,result:{}});send({method:'item/completed',params:{threadId:'fixture',item:{type:'agentMessage',text:JSON.stringify(actions[n++])}}});send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'completed'}}});}else send({id:m.id,result:{}});});`;
 const connection=new CodexServer(process.execPath,['-e',script],tmpdir(),{...process.env});class Offline extends CodexProvider{override async ready(){}}const provider=new Offline({executable:process.execPath,harness,dreamHarness:harness});provider.server=connection;
 try{await dreamMemory({tools,provider,guidance:'Fixture'});assert.match(stack.read('unfinished').content,/because summer heat/);assert.equal(stack.pending().length,0);}finally{await provider.close();}
}));
test('Codex Dream timeout closes transport without replay',async()=>{
 const script=`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='thread/start')process.stdout.write(JSON.stringify({id:m.id,result:{thread:{id:'fixture'}}})+'\\n');});`;
 const connection=new CodexServer(process.execPath,['-e',script],tmpdir(),{...process.env});class Offline extends CodexProvider{override async ready(){}}const provider=new Offline({executable:process.execPath,harness,dreamHarness:harness});provider.server=connection;
 try{await assert.rejects(provider.next({mode:'dream',instructions:'fixture',history:[],tools:DREAM_TOOLS,timeoutMs:40}),/timed out/);assert.equal(connection.closed,true);}finally{await provider.close();}
});
test('Dream advertises strict action schemas rather than an extraction envelope',()=>{const schema=actionSchema(DREAM_TOOLS);const visit=(v:any)=>{if(!v||typeof v!=='object')return;if(v.type==='object'){assert.deepEqual([...v.required].sort(),Object.keys(v.properties).sort());assert.equal(v.additionalProperties,false);}for(const child of Object.values(v))if(Array.isArray(child))child.forEach(visit);else visit(child);};visit(schema);assert.ok(schema.properties.action);assert.equal(schema.properties.candidates,undefined);});
