import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
const product = process.env.AUGMENT_TEST_PRODUCT ? resolve(process.env.AUGMENT_TEST_PRODUCT) : resolve(import.meta.dirname, '../..');
const load = (path:string) => import(pathToFileURL(join(product,path)).href);
const {actionSchema,parseAction,InvalidActionResponse,ACTION_SCHEMA,correctedAction}=await load('app/providers/protocol.ts');
const {HttpProvider}=await load('app/providers/http.ts');
const {CodexProvider}=await load('app/providers/codex.ts');
const {CodexServer}=await load('app/providers/codex-server.ts');
const {Agent}=await load('app/agent.ts');
const {Tools}=await load('app/tools.ts');
const {Skills}=await load('app/skills.ts');
const {ModRegistry}=await load('app/mods.ts');
const {ConsoleUI}=await load('app/console.ts');
const {replyPreview}=await load('app/providers/reply-stream.ts');
const harness='{{instructions}}\n{{tools}}\n{{conversation}}';
const spec={name:'capture',description:'Offline exact-data fixture',parameters:{type:'object',additionalProperties:false,properties:{command:{type:'string'},nested:{type:'object',additionalProperties:false,properties:{values:{type:'array',items:{type:'string'}},nullable:{type:['string','null']}},required:['values','nullable']},timeout_ms:{type:'integer',minimum:1,maximum:1000}},required:['command','nested']}};
const args={command:'printf \'%s\\n\' "double \\"quotes\\""\ncat <<\'END\'\nC:\\new\\test\n{{conversation}}\nEND',nested:{values:['"','\\','\n','null'],nullable:null}};
const wire={...args,timeout_ms:null};
const tool=(argumentsValue:any=wire,name='capture')=>JSON.stringify({action:{kind:'tool',tool:name,arguments:argumentsValue}});
const reply=JSON.stringify({action:{kind:'reply',message:'done'}});
const input={instructions:'Offline test',history:[],tools:[spec]};
function strict(value:any){if(!value||typeof value!=='object')return;if(value.type==='object'){assert.equal(value.additionalProperties,false);assert.deepEqual([...value.required].sort(),Object.keys(value.properties).sort());}for(const child of Object.values(value))Array.isArray(child)?child.forEach(strict):strict(child);}

test('every shipped tool produces strict Codex schema, including nested requirements and optional fields',async()=>{
 const specs:any[]=[];
 for(const base of ['tools','mods']){async function visit(dir:string){for(const e of await readdir(dir,{withFileTypes:true})){if(e.name==='node_modules')continue;const p=join(dir,e.name);if(e.isDirectory())await visit(p);else if(e.name==='tool.json'){const d=JSON.parse(await readFile(p,'utf8'));specs.push(d);}}}await visit(join(product,base));}
 assert.ok(specs.length>=13);const schema=actionSchema(specs);assert.equal(schema.type,'object');assert.equal(schema.anyOf,undefined);strict(schema);
});
test('structured object preserves exact quoted scripts, backslashes, nested objects/arrays and genuine null',()=>{assert.deepEqual(parseAction(tool(),[spec]),{kind:'tool',tool:'capture',arguments:args});strict(actionSchema([spec]));});
test('schema rejects disabled/unknown, wrong types, extras, bounds, missing required and double encoding',()=>{
 for(const text of [tool(wire,'disabled'),tool({...wire,extra:1}),tool({...wire,timeout_ms:0}),tool({...wire,timeout_ms:'3'}),tool({...wire,nested:{values:[1],nullable:null}}),tool({command:'missing nested',timeout_ms:null}),tool(JSON.stringify(wire)),JSON.stringify({kind:'tool',tool:'capture',arguments:JSON.stringify(wire)}),'not JSON'])assert.throws(()=>parseAction(text,[spec]),InvalidActionResponse);
 assert.throws(()=>parseAction(tool(),[]),InvalidActionResponse);
 assert.throws(()=>actionSchema([{...spec,parameters:{type:'object',properties:{},additionalProperties:true}}]),/closed/);
 assert.throws(()=>actionSchema([{...spec,parameters:{...spec.parameters,not:{}}}]),/Unsupported/);
});
test('legacy fixture parser is deliberate; reply preview supports both envelopes without showing tool JSON',()=>{
 assert.equal(parseAction(JSON.stringify({kind:'tool',tool:'capture',arguments:JSON.stringify(args)})).kind,'tool');
 assert.equal(replyPreview(reply),'done');assert.equal(replyPreview('{"kind":"reply","message":"old"}'),'old');assert.equal(replyPreview(tool()),'');
});
test('nullable nested objects and arrays retain null data while optional sentinels are decoded',()=>{
 const child={type:'object',additionalProperties:false,properties:{value:{type:'string'},optional:{type:'integer'}},required:['value']};
 const nestedSpec={name:'nested',description:'Nested union',parameters:{type:'object',additionalProperties:false,properties:{items:{type:'array',items:{...child,type:['object','null']}}},required:['items']}};
 strict(actionSchema([nestedSpec]));
 assert.deepEqual(parseAction(tool({items:[{value:'quoted\\n\"',optional:null},null]},'nested'),[nestedSpec]).arguments,{items:[{value:'quoted\\n\"'},null]});
});
test('corrective attempts accumulate token usage without pretending unknown counts are known',async()=>{
 for(const missing of [false,true]){let n=0,last:any;await correctedAction({...input,onUsage:(v:any)=>last=v},async(i:any)=>{n++;if(!missing||n>1)i.onUsage({input:10,cachedInput:2,output:3});if(n===1)throw new InvalidActionResponse();return {kind:'reply',message:'done'};});assert.equal(n,2);assert.deepEqual(last,missing?{input:null,cachedInput:null,output:null}:{input:20,cachedInput:4,output:6});}
});
async function http(responses:any[],work:(p:any,requests:any[])=>Promise<void>){
 const requests:any[]=[];const server=createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;requests.push(JSON.parse(body));const v=responses[Math.min(requests.length-1,responses.length-1)];if(v==='disconnect'){req.socket.destroy();return;}if(typeof v==='number'){res.writeHead(v);res.end();return;}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(v?.envelope??{choices:[{finish_reason:'stop',message:{content:v}}]}));});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const port=(server.address() as any).port;
 const provider=new HttpProvider({type:'openai-compatible',model:'offline',base_url:`http://127.0.0.1:${port}/v1`},{harness,compactionHarness:harness,dreamHarness:harness});
 try{await work(provider,requests);}finally{await new Promise<void>(r=>server.close(()=>r()));}
}
async function agentFixture(provider:any,work:(agent:any,root:string)=>Promise<void>){
 const root=await mkdtemp(join(tmpdir(),'augment-structured-'));try{
 for(const d of ['skills','config','fixture-tools/capture'])await mkdir(join(root,d),{recursive:true});
 await writeFile(join(root,'fixture-tools/capture/tool.json'),JSON.stringify({...spec,usageSkill:'capture-use',entry:'capture.ts',defaults:{enabled:true}}));
 await writeFile(join(root,'fixture-tools/capture/capture.ts'),`import {appendFile} from 'node:fs/promises';import {join} from 'node:path';export async function execute(c,a){await appendFile(join(c.root,'executed.jsonl'),JSON.stringify(a)+'\\n');return {ok:true,data:{exitCode:0}};}`);
 await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\n');
 await mkdir(join(root,'skills/capture-use'),{recursive:true});await writeFile(join(root,'skills/capture-use/SKILL.md'),'---\nname: capture-use\ndescription: Use when capturing exact fixture arguments\n---\nCapture the exact structured arguments once.\n');
 const tools=new Tools({skills:new Skills(join(root,'skills')),cwd:root,toolRoot:join(root,'fixture-tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
 const agent=new Agent({provider:{next:async(input:any)=>!tools.loaded.has('capture-use')?{kind:'tool',tool:'load-skill',arguments:{name:'capture-use'}}:provider.next(input)},tools,personality:'Offline fixture',maxSteps:5});await work(agent,root);
 }finally{await rm(root,{recursive:true,force:true});}
}
test('actual HTTP envelope/Agent: malformed then corrected executes once; feedback is bounded and not transcript evidence',async()=>{
 await http([tool(JSON.stringify(wire)),tool(),reply],async(p,requests)=>agentFixture(p,async(a,root)=>{
 assert.equal(await a.run('capture once'),'done');const lines=(await readFile(join(root,'executed.jsonl'),'utf8')).trim().split('\n');assert.equal(lines.length,1);assert.deepEqual(JSON.parse(lines[0]),args);assert.equal(requests.length,3);assert.match(requests[1].messages[0].content,/failed action\/schema/);assert.doesNotMatch(JSON.stringify(a.history),/failed action\/schema|JSON inside a string/);strict(requests[0].response_format.json_schema.schema);
 }));
});
test('earlier successful tool remains once when later decision exhausts three invalid responses',async()=>{
 await http([tool(),tool(wire,'disabled')],async(p,requests)=>agentFixture(p,async(a,root)=>{
 await assert.rejects(a.run('capture'),/earlier actions may have completed/);assert.equal(requests.length,4);assert.equal((await readFile(join(root,'executed.jsonl'),'utf8')).trim().split('\n').length,1);assert.equal(a.history.filter((e:any)=>e.role==='tool').length,2);
 }));
});
test('HTTP unknown/disabled or repeated malformed response never dispatches, bounded at three requests',async()=>{
 await http(['{"kind":"tool","arguments":"{broken"}'],async(p,requests)=>agentFixture(p,async(a,root)=>{await assert.rejects(a.run('bad'),InvalidActionResponse);assert.equal(requests.length,3);await assert.rejects(readFile(join(root,'executed.jsonl')),/ENOENT/);}));
});
test('HTTP transport errors, service errors, refusals, incomplete and invalid envelopes are never replayed',async()=>{
 for(const v of ['disconnect',429,{envelope:{choices:[{finish_reason:'length',message:{content:tool()}}]}},{envelope:{choices:[{finish_reason:'stop',message:{refusal:'no',content:tool()}}]}},{envelope:{choices:[]}}])await http([v],async(p,requests)=>{await assert.rejects(p.next(input));assert.equal(requests.length,1);});
});
async function codex(responses:string[],work:(p:any)=>Promise<void>){
 const script=`const readline=require('node:readline');let n=0;const responses=${JSON.stringify(responses)};const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line),p=m.params;if(m.method==='thread/start'){send({id:m.id,result:{thread:{id:'fixture'}}});}else if(m.method==='turn/start'){if(!p.outputSchema.properties.action)process.exit(8);send({id:m.id,result:{}});const text=responses[Math.min(n++,responses.length-1)];if(text==='transport-failure'){send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'failed',error:{message:'offline failure'}}}});return;}send({method:'item/agentMessage/delta',params:{threadId:'fixture',delta:text}});send({method:'item/completed',params:{threadId:'fixture',item:{type:'agentMessage',text}}});send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'completed'}}});}else send({id:m.id,result:{}});});`;
 const p=new CodexProvider({executable:process.execPath,harness,compactionHarness:harness,dreamHarness:harness});p.ready=async()=>{};p.server=new CodexServer(process.execPath,['-e',script],tmpdir(),{...process.env});try{await work(p);}finally{await p.close();}
}
test('actual Codex notifications: malformed then corrected object reaches Agent dispatcher exactly once',async()=>{
 await codex([tool('malformed'),tool(),reply],p=>agentFixture(p,async(a,root)=>{assert.equal(await a.run('once'),'done');assert.equal((await readFile(join(root,'executed.jsonl'),'utf8')).trim().split('\n').length,1);assert.deepEqual(JSON.parse((await readFile(join(root,'executed.jsonl'),'utf8')).trim()),args);}));
});
test('Codex invalid exhaustion is three attempts and failed turns are not retried',async()=>{
 for(const response of ['broken','transport-failure'])await codex([response],async p=>{let count=0;p.server.request=((original:any)=>async(method:string,...args:any[])=>{if(method==='turn/start')count++;return original.call(p.server,method,...args);})(p.server.request);await assert.rejects(p.next(input));assert.equal(count,response==='broken'?3:1);});
});
test('compaction and Dream retain original response contracts and have no corrective retries',async()=>{
 const text=JSON.stringify({kind:'reply',message:'summary',tool:'',arguments:'{}'});
 await http([text],async(p,requests)=>{assert.deepEqual(await p.next({...input,mode:'compaction',tools:[]}),{kind:'reply',message:'summary'});assert.deepEqual(requests[0].response_format.json_schema.schema,ACTION_SCHEMA);});
 const schema={type:'object',properties:{candidates:{type:'array',items:{type:'string'}}},required:['candidates'],additionalProperties:false};
 await http(['{"candidates":[]}'],async(p,requests)=>{assert.deepEqual(await p.next({...input,mode:'dream',tools:[],responseSchema:schema}),{kind:'reply',message:'{"candidates":[]}'});assert.deepEqual(requests[0].response_format.json_schema.schema,schema);});
 await http(['broken'],async(p,requests)=>{await assert.rejects(p.next({...input,mode:'compaction'}));assert.equal(requests.length,1);});
});
test('human terminal command success wording preserves numeric data and excludes failures/timeouts/signals',()=>{
 for(const [ok,data,want] of [[true,{exitCode:0},'success'],[false,{exitCode:2},'exit 2'],[false,{exitCode:0,timedOut:true},'exit 0'],[false,{exitCode:null,signal:'SIGTERM'},'exit unknown'],[true,{exitCode:0,signal:'SIGTERM'},'exit 0']] as const){
 const ui=new ConsoleUI(true);const lines:string[]=[];ui.lines=(text:string)=>lines.push(text);ui.waiting=()=>{};const before=JSON.stringify(data);ui.event({type:'tool_result',name:'run-command',result:{ok,data}});assert.match(lines.join('\n'),new RegExp(want));if(want!=='success')assert.doesNotMatch(lines.join('\n'),/success/);assert.equal(JSON.stringify(data),before);
 }
});
