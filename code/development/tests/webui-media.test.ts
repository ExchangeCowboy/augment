import test from 'node:test';
import {stringify} from 'smol-toml';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,mkdir,symlink,link,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import sharp from 'sharp';
import {initializeData} from '../../app/paths.ts';
import {parseConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {MediaStore,MAX_IMAGE,providerImages,mediaDirectives} from '../../app/webui/media.ts';
import {HttpProvider} from '../../app/providers/http.ts';
import {CodexProvider} from '../../app/providers/codex.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {WorkingContext} from '../../app/context.ts';
import type {ProviderInput} from '../../app/types.ts';
const root=resolve(import.meta.dirname,'../..');
const harness='{{instructions}}\n{{tools}}\n{{conversation}}';
async function pixels(){return sharp({create:{width:13,height:9,channels:3,background:{r:203,g:17,b:89}}}).png().toBuffer();}
async function assertPixels(bytes:Uint8Array){const result=await sharp(bytes).raw().toBuffer({resolveWithObject:true});assert.equal(result.info.width,13);assert.equal(result.info.height,9);assert.deepEqual([...result.data.subarray(0,3)],[203,17,89]);}

test('authenticated real HTTP media admission, native Agent to HTTP provider pixels, durable revisions/history, owned artifacts and deletion',{timeout:30000},async()=>{
 const dataRoot=await mkdtemp(join(tmpdir(),'augment-media-'));let web:Awaited<ReturnType<typeof startWebUI>>|undefined,calls=0,hold=false,release=()=>{};
 const observed:any[]=[];const endpoint=createServer(async(req,res)=>{try{let body='';for await(const b of req)body+=b;const value=JSON.parse(body);observed.push(value);calls++;const parts=value.messages[0].content;if(Array.isArray(parts)){const images=parts.filter((v:any)=>v.type==='image_url');assert.equal(images.length,calls===1?1:2);await assertPixels(Buffer.from(images[0].image_url.url.split(',')[1],'base64'));}if(hold)await new Promise<void>(r=>release=r);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({action:{kind:'reply',message:'Offline transport fixture\n\n```js\nlet x=1;\n```\n\nMEDIA:'+join(dataRoot,'workspace/web-artifacts',current,'result.png')+'\nFILE:'+join(dataRoot,'workspace/web-artifacts',current,'result.txt')+'\nMEDIA:/etc/passwd'}})}}]}));}catch(e){res.writeHead(500);res.end();}});let current='';
 await new Promise<void>(r=>endpoint.listen(0,'127.0.0.1',r));const address=endpoint.address() as any;
 const provider={type:'openai-compatible' as const,model:'offline-vision-fixture',base_url:`http://127.0.0.1:${address.port}/v1`,vision:true};
 try{
  await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/webui.toml'),'bind="127.0.0.1"\n');await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nremember=true\n');await writeFile(join(dataRoot,'config/augment.toml'),'[onboarding]\nfirst_run=false\n[skill_learning]\nforeground=false\nbackground=false\n');
  const options={root,dataRoot,config:parseConfig({provider,tools:{},skill_learning:{foreground:false,background:false}}),port:0};await writeFile(join(dataRoot,'config/augment.toml'),stringify(options.config as any));web=await startWebUI(options);
  const req=async(path:string,value?:unknown,cookie='',method?:string)=>fetch(web!.url+path,{method:method??(value===undefined?'GET':'POST'),headers:{Origin:web!.url,'Content-Type':'application/json',Cookie:cookie},...(value===undefined?{}:{body:JSON.stringify(value)})});
  const password=(await readFile(web.passwordFile,'utf8')).trim();const login=async()=>{const r=await req('/api/login',{password});assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0];};const one=await login(),two=await login();
  const a=await (await req('/api/sessions',{title:'Pixels'},one)).json() as any,b=await (await req('/api/sessions',{title:'Other'},two)).json() as any;current=a.id;const path='/api/sessions/'+a.id,other='/api/sessions/'+b.id;
  const png=await pixels();const upload=async(bytes=png,type='image/png',cookie=one,multipart=true)=>{let body:any=bytes;const headers:any={Origin:web!.url,Cookie:cookie};if(multipart){body=new FormData();body.append('image',new Blob([bytes],{type}),'pixels.png');}else headers['Content-Type']=type;return fetch(web!.url+path+'/uploads',{method:'POST',headers,body});};
  assert.equal((await upload(png,'image/png','')).status,401);assert.equal((await req(path+'/draft')).status,401);
  assert.equal((await upload(Buffer.from('not pixels'))).status,415);assert.equal((await upload(png,'text/html')).status,415);assert.equal((await upload(png,'image/jpeg')).status,415);assert.equal((await upload(png.subarray(0,30))).status,415);assert.equal((await upload(Buffer.alloc(MAX_IMAGE+1),'image/png',one,false)).status,413);
  const huge=await sharp({create:{width:8193,height:1,channels:3,background:'red'}}).png().toBuffer();assert.equal((await upload(huge)).status,415);
  const form=new FormData();form.append('image',new Blob([png],{type:'image/png'}));form.append('path','/etc/passwd');assert.equal((await fetch(web.url+path+'/uploads',{method:'POST',headers:{Origin:web.url,Cookie:one},body:form})).status,400);
  assert.equal((await fetch(web.url+path+'/uploads',{method:'POST',headers:{Cookie:one,'Content-Type':'image/png'},body:png})).status,403);
  const uploaded=await upload();assert.equal(uploaded.status,201);const image=await uploaded.json() as any;assert.match(image.id,/^[a-f0-9-]{36}$/);assert.equal(image.width,13);
  const imagePath=path+'/media/'+image.id;assert.equal((await req(imagePath)).status,401);assert.equal((await req(other+'/media/'+image.id,undefined,two)).status,404);assert.equal((await req(other+'/draft',{revision:0,text:'',images:[image.id]},two)).status,404);
  assert.equal((await req(path+'/draft',{revision:0,text:'',images:['../../etc/passwd']},one)).status,400);assert.equal((await req(path+'/draft',{revision:0,text:'',images:[image.id,image.id]},one)).status,400);assert.equal((await req('/api/sessions/not-a-chat/uploads',{},one)).status,404);
  assert.equal((await req(path+'/draft',{revision:0,text:'durable text',images:[image.id]},one)).status,200);assert.equal((await req(path+'/draft',{revision:0,text:'stale',images:[]},two)).status,409);
  await web.close();web=await startWebUI(options);const restored=await (await req(path+'/draft',undefined,two)).json() as any;assert.equal(restored.text,'durable text');assert.equal(restored.images[0].id,image.id);assert.equal(calls,0);await assertPixels(new Uint8Array(await (await req(imagePath,undefined,one)).arrayBuffer()));
  assert.equal((await req(path+'/media/'+image.id,{},one,'DELETE')).status,409);
  const artifacts=join(dataRoot,'workspace/web-artifacts',a.id);await mkdir(artifacts,{recursive:true});await writeFile(join(artifacts,'result.png'),png);await writeFile(join(artifacts,'result.txt'),'owned artifact text\n');
  hold=true;assert.equal((await req(path+'/turn',{message:'',images:[image.id],draftRevision:1},one)).status,202);
  for(let i=0;i<100&&calls===0;i++)await new Promise(r=>setTimeout(r,10));assert.equal(calls,1);
  assert.equal((await req(path,{confirm:a.id,revision:0,draftRevision:2},one,'DELETE')).status,409);hold=false;release();
  let done:any;for(let i=0;i<200;i++){done=await (await req(path,undefined,one)).json();if(!done.busy)break;await new Promise(r=>setTimeout(r,10));}assert.equal(done.error,null);assert.equal(done.history[0].content,'');assert.equal(done.history[0].images[0].id,image.id);const reply=done.history.at(-1);assert.equal(reply.files.length,1);assert.equal(reply.images.length,1);assert.ok(!reply.content.includes('/etc/passwd'));
  const file=reply.files.find((f:any)=>f.mime==='text/plain');const fileReply=await req(path+'/media/'+file.id+'?download=1',undefined,two);assert.equal(await fileReply.text(),'owned artifact text\n');assert.match(fileReply.headers.get('content-disposition')!,/^attachment/);assert.equal((await req(other+'/media/'+file.id,undefined,one)).status,404);
  await writeFile(join(artifacts,'result.txt'),'second snapshotted file\n');assert.equal((await req(path+'/turn',{message:'native subsequent turn'},one)).status,202);for(let i=0;i<200;i++){done=await (await req(path,undefined,one)).json();if(!done.busy)break;await new Promise(r=>setTimeout(r,10));}assert.equal(done.error,null);assert.equal(calls,2);assert.ok(Array.isArray(observed[1].messages[0].content));assert.notEqual(done.history.at(-1).files[0].id,file.id);assert.equal(await (await req(path+'/media/'+done.history.at(-1).files[0].id+'?download=1',undefined,one)).text(),'second snapshotted file\n');assert.equal(await (await req(path+'/media/'+file.id+'?download=1',undefined,one)).text(),'owned artifact text\n');
  await web.close();web=await startWebUI(options);done=await (await req(path,undefined,two)).json();assert.equal(done.history[0].images[0].id,image.id);assert.equal(calls,2);const native=await new RememberStore(dataRoot).load(a.id);assert.equal(native[0].images![0].id,image.id);const nativeImages=await providerImages(dataRoot,a.id,native);await assertPixels(nativeImages[0].bytes);await assert.rejects(providerImages(dataRoot,b.id,native),/ownership/);
  const extra=await (await upload()).json() as any;assert.equal((await req(path+'/draft',{revision:2,text:'remove me',images:[extra.id]},one)).status,200);assert.equal((await req(path+'/draft',{revision:3,text:'kept text',images:[]},one)).status,200);assert.equal((await req(path+'/media/'+extra.id,undefined,one)).status,404);
  assert.equal((await req(path,{confirm:b.id,revision:0,draftRevision:4},one,'DELETE')).status,409);assert.equal((await req(path,{confirm:a.id,revision:0,draftRevision:3},one,'DELETE')).status,409);await new MediaStore(dataRoot).remove(a.id,image.id);const missing=await (await req(path,undefined,one)).json() as any;assert.equal(missing.history[0].missingMedia,1);await assert.rejects(providerImages(dataRoot,a.id,await new RememberStore(dataRoot).load(a.id)));assert.equal((await req(path,{confirm:a.id,revision:0,draftRevision:4},one,'DELETE')).status,200);
  assert.equal((await req(path,undefined,one)).status,404);assert.equal((await req(imagePath,undefined,two)).status,404);assert.deepEqual(await new RememberStore(dataRoot).load(a.id),[]);await assert.rejects(stat(artifacts));await assert.rejects(stat(join(dataRoot,'app/metrics',a.id+'.usage.json')));
  const db=new DatabaseSync(join(dataRoot,'memory/mainmemory.db'));assert.equal(db.prepare('SELECT COUNT(*) AS n FROM images').get()!.n,0);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM messages').get()!.n,0);db.close();
  await web.close();web=await startWebUI(options);assert.equal((await req(path,undefined,one)).status,404);assert.equal((await req(other,undefined,two)).status,200);
 }finally{release();await web?.close();await new Promise<void>(r=>endpoint.close(()=>r()));await rm(dataRoot,{recursive:true,force:true});}
});

test('artifact snapshots reject traversal, private roots, symlinks, hardlinks, MIME and size, and remain owned',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-artifacts-')),chat='web-11111111-1111-4111-8111-111111111111',store=new MediaStore(root);try{const dir=store.artifactRoot(chat);await mkdir(dir,{recursive:true});const outside=join(root,'private.txt');await writeFile(outside,'private');await writeFile(join(dir,'ok.txt'),'public output');await symlink(outside,join(dir,'leak.txt'));await link(outside,join(dir,'hard.txt'));await symlink(root,join(dir,'nested'));await writeFile(join(dir,'fake.pdf'),'not pdf');await writeFile(join(dir,'bad.txt'),Buffer.from([0,255]));await writeFile(join(dir,'exec.html'),'<script>bad</script>');
 for(const path of [outside,join(dir,'../private.txt'),join(dir,'leak.txt'),join(dir,'hard.txt'),join(dir,'nested/private.txt'),join(dir,'fake.pdf'),join(dir,'bad.txt'),join(dir,'exec.html')])await assert.rejects(store.capture(chat,path));
 const file=await store.capture(chat,join(dir,'ok.txt'));await writeFile(join(dir,'ok.txt'),'new bytes');assert.equal((await store.get(chat,file.id)).bytes.toString(),'public output');await assert.rejects(store.get('web-22222222-2222-4222-8222-222222222222',file.id));assert.equal((await stat(store.file)).mode&0o777,0o600);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('HTTP unsupported capability fails before network; Codex actual schema image data URL, model capability fails closed',async()=>{
 const bytes=await pixels(),input:ProviderInput={instructions:'fixture',history:[{role:'user',content:'pixels'}],tools:[],images:[{id:'fixture',index:0,mime:'image/png',bytes}]};const http=new HttpProvider({model:'text-only',base_url:'http://127.0.0.1:1'}, {harness,compactionHarness:harness});await assert.rejects(http.next(input),/capability/);
 const codex=new CodexProvider({model:'fixture',executable:'/not-launched',harness});let turn:any;let supported=true;
 // Native app-server RPC seam; no login/owner credentials and no synthesized vision result.
 const server:any={closed:false,request:async(method:string,value:any)=>{if(method==='model/list')return {data:[{id:'fixture',model:'fixture',inputModalities:supported?['text','image']:['text']}]};if(method==='thread/start')return {thread:{id:'thread'}};if(method==='turn/start'){turn=value;queueMicrotask(()=>{server.onNotification('item/completed',{threadId:'thread',item:{type:'agentMessage',text:JSON.stringify({action:{kind:'reply',message:'Offline RPC fixture'}})}});server.onNotification('turn/completed',{threadId:'thread',turn:{status:'completed'}});});}return {};}};codex.server=server;const result=await codex.next(input);assert.equal(result.kind,'reply');assert.equal(turn.input[2].type,'image');await assertPixels(Buffer.from(turn.input[2].url.split(',')[1],'base64'));assert.ok(!JSON.stringify(turn).includes('/not-launched'));supported=false;turn=null;await assert.rejects(codex.next(input),/does not advertise/);assert.equal(turn,null);
});

test('compacted native context retains original image references rather than claiming summarized pixels',async()=>{const image={role:'user' as const,content:'original',images:[{id:'fixture',chat:'fixture'}]};const context=new WorkingContext(16000,0,'summary');context.through=1;context.summary='text summary';const view=await context.prepare({async next(){throw Error('unexpected');}},{instructions:'',history:[image,{role:'user',content:'next'}],tools:[]},[],()=>{});assert.ok(view.includes(image));});
test('media transport preserves fenced literal directives and formatting while hiding transport paths',()=>{const source='Code:\n```text\nMEDIA:/literal/not-an-attachment.png\n```\n\n| A | B |\n|---|---|\nMEDIA:/owned/output.png\nFILE:/owned/result.txt\nhttps://example.test';const value=mediaDirectives(source);assert.deepEqual(value.paths,['/owned/output.png','/owned/result.txt']);assert.ok(value.text.includes('MEDIA:/literal/not-an-attachment.png'));assert.ok(value.text.includes('| A | B |'));assert.ok(!value.text.includes('/owned/'));});
