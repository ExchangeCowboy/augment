import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {HttpProvider} from '../../app/providers/http.ts';
const input={instructions:'Synthetic fixture',history:[],tools:[]};
for(const streaming of [true,false])test(`HTTP recovery catches closed repetitive response in one ${streaming?'SSE delta':'JSON body'}`,async()=>{
 let calls=0;const content=JSON.stringify({action:{kind:'reply',message:'synthetic '+'.*'.repeat(5000)+' end'}});
 const server=createServer((req,res)=>{calls++;req.resume();req.on('end',()=>{if(streaming){res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');}else res.end(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]}));});});
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const p=new HttpProvider({type:'openai-compatible',model:'fixture',base_url:`http://127.0.0.1:${(server.address() as any).port}`},{harness:'{{instructions}}',compactionHarness:'{{instructions}}'});
 try{await assert.rejects(p.next(input),/repetitive/i);assert.equal(calls,1);}finally{await p.close();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
