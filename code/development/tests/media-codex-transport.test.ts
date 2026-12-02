import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import sharp from 'sharp';
import {CodexServer} from '../../app/providers/codex-server.ts';
import {CodexProvider} from '../../app/providers/codex.ts';

test('Codex native JSON-RPC subprocess transports actual normalized image pixels and rejects missing/text-only catalog capability',async()=>{
 const root=resolve(import.meta.dirname,'../..');
 const script=`const sharp=require('sharp');const readline=require('node:readline');const send=v=>process.stdout.write(JSON.stringify(v)+'\\n');readline.createInterface({input:process.stdin}).on('line',async line=>{const m=JSON.parse(line),p=m.params;try{
 if(m.method==='model/list')send({id:m.id,result:{data:[{id:'vision-fixture',model:'vision-fixture',inputModalities:['text','image']},{id:'text-fixture',model:'text-fixture',inputModalities:['text']}]}});
 else if(m.method==='thread/start')send({id:m.id,result:{thread:{id:'fixture'}}});
 else if(m.method==='turn/start'){const image=p.input.find(i=>i.type==='image');if(!image||!image.url.startsWith('data:image/png;base64,')||p.input.some(i=>i.type==='localImage'))throw Error('Missing byte transport');const raw=await sharp(Buffer.from(image.url.split(',')[1],'base64')).raw().toBuffer({resolveWithObject:true});if(raw.info.width!==13||raw.info.height!==9||raw.data[0]!==203||raw.data[1]!==17||raw.data[2]!==89)throw Error('Wrong pixels');send({id:m.id,result:{turn:{id:'fixture'}}});send({method:'item/completed',params:{threadId:'fixture',item:{type:'agentMessage',text:JSON.stringify({action:{kind:'reply',message:'Offline RPC bytes verified'}})}}});send({method:'turn/completed',params:{threadId:'fixture',turn:{status:'completed'}}});}
 else send({id:m.id,result:{}});
 }catch(e){send({id:m.id,error:{code:-32000,message:'Fixture byte assertion failed'}});}});`;
 const connection=new CodexServer(process.execPath,['-e',script],root,{...process.env});
 const provider=new CodexProvider({executable:process.execPath,model:'vision-fixture',harness:'{{instructions}}\n{{tools}}\n{{conversation}}'});provider.server=connection;
 try{const bytes=await sharp({create:{width:13,height:9,channels:3,background:{r:203,g:17,b:89}}}).png().toBuffer();const input={instructions:'offline only',history:[{role:'user' as const,content:'pixels'}],tools:[],images:[{id:'opaque',index:0,mime:'image/png',bytes}]};assert.equal((await provider.next(input)).kind,'reply');provider.model='text-fixture';await assert.rejects(provider.next(input),/does not advertise/);provider.model='unknown-fixture';await assert.rejects(provider.next(input),/does not advertise/);assert.equal(connection.closed,false);}finally{await provider.close();}
});
