import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {HttpProvider} from '../../app/providers/http.ts';
import {CodexProvider} from '../../app/providers/codex.ts';
import {CodexServer} from '../../app/providers/codex-server.ts';
import {startReview,receipts,closeReviews} from '../../app/skill-learning.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
const harness=await readFile(new URL('../../app/prompts/skill-review-harness.md',import.meta.url),'utf8');
const skill='---\nname: verified-check\ndescription: Use when checking a verified procedure\n---\nRun the verified check.\n';
const good=JSON.stringify({action:{kind:'reply',message:JSON.stringify({changes:[{name:'verified-check',content:skill}]})}});
test('native review cancellation aborts an in-flight correction without a third request',async()=>{
 let calls=0,started!:()=>void;const entered=new Promise<void>(r=>started=r);
 const server=createServer(async(req,res)=>{req.resume();calls++;if(calls===1){res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({action:{kind:'reply',message:'malformed proposal'}})}}]}));}else started();});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const provider=new HttpProvider({type:'openai-compatible',model:'fixture',base_url:`http://127.0.0.1:${(server.address() as any).port}`},{harness,compactionHarness:harness,dreamHarness:harness}),cancel=new AbortController();
 try{const pending=provider.next({mode:'skill-review',tools:[],history:[],instructions:'Synthetic review',signal:cancel.signal});await entered;cancel.abort();await assert.rejects(pending);assert.equal(calls,2);}finally{await provider.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
// Preserve the malformed proposal and wrong-envelope fixtures: correction may
// regenerate only this read-only proposal, never replay any owner action.
const responses=[JSON.stringify({action:{kind:'reply',message:'not JSON PRIVATE_PAYLOAD'}}),JSON.stringify({changes:[]}),good];
for(const transport of ['http','codex'])for(const valid of [true,false])test(`native ${transport} review ${valid?'corrects malformed proposals and commits exactly one verified skill':'exhausts malformed proposals without saves or task replay'}`,async()=>{
 const replies=valid?responses:[responses[0],responses[1],responses[0]];
 const root=await mkdtemp(join(tmpdir(),'review-wire-'));let provider:any,server:any,requests=0;const prompts:string[]=[];
 try{
  for(const dir of ['config','skills','workspace','identity'])await mkdir(join(root,dir));
  await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=3\n');
  await writeFile(join(root,'config/mods.toml'),'[mods]\nedit-file=true\nremember=false\n');
  const tools=new Tools({skills:new Skills(join(root,'skills'),''),cwd:join(root,'workspace')});tools.sessionId='fixture';
  if(transport==='http'){
   server=createServer(async(req,res)=>{let body='';for await(const c of req)body+=c;const input=JSON.parse(body);prompts.push(input.messages[0].content);assert.equal(input.response_format.json_schema.schema.properties.action.anyOf.length,1);res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:replies[requests++]}}]}));});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
   provider=new HttpProvider({type:'openai-compatible',model:'fixture',base_url:`http://127.0.0.1:${server.address().port}`},{harness,compactionHarness:harness,dreamHarness:harness});
  }else{
   const script=`const rl=require('node:readline');const replies=${JSON.stringify(replies)};let n=0;const send=x=>console.log(JSON.stringify(x));rl.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='thread/start'){send({id:m.id,result:{thread:{id:'fixture'}}});}else if(m.method==='turn/start'){if(m.params.outputSchema.properties.action.anyOf.length!==1)process.exit(9);send({id:m.id,result:{}});send({method:'item/completed',params:{threadId:'fixture',item:{type:'agentMessage',text:replies[n++]}}});send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'completed'}}});}else send({id:m.id,result:{}});});`;
   class Offline extends CodexProvider{override async ready(){}}
   provider=new Offline({executable:process.execPath,harness,dreamHarness:harness});provider.server=new CodexServer(process.execPath,['-e',script],root,{...process.env});
  }
  const failures:any[]=[];await startReview({tools,session:'fixture',history:[{role:'user',content:'Synthetic verified evidence'}],factory:()=>provider,notice:()=>{},failure:f=>failures.push(f)}).done;
  if(valid){assert.deepEqual(failures,[]);assert.equal(receipts(root,'fixture').length,1);assert.equal(await readFile(join(tools.skills.root,'verified-check/SKILL.md'),'utf8'),skill);}
  else{assert.equal(failures.length,1);assert.equal(failures[0].pending,true);assert.equal(failures[0].saved,0);assert.equal(receipts(root,'fixture').length,0);assert.doesNotMatch(JSON.stringify(failures),/PRIVATE_PAYLOAD/);}
  if(transport==='http'){assert.equal(requests,3);assert.doesNotMatch(prompts[0],/Do not\s+encode it as a string/);assert.doesNotMatch(prompts[1],/PRIVATE_PAYLOAD/);}
 }finally{await closeReviews(root);await provider?.close();if(server)await new Promise<void>(r=>server.close(()=>r()));await rm(root,{recursive:true,force:true});}
});
