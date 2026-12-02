import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import sharp from 'sharp';
import {initializeData} from '../../app/paths.ts';
import {parseConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
import {MediaStore} from '../../app/webui/media.ts';
import {RememberStore} from '../../mods/remember/store.ts';
import {DatabaseSync} from 'node:sqlite';
import {receipts,removeConversationReviews} from '../../app/skill-learning.ts';

test('unsupported authenticated image admission retains draft; durable deletion intent recovers exact native ownership after handled cleanup failure',{timeout:10000},async()=>{
 const root=resolve(import.meta.dirname,'../..'),dataRoot=await mkdtemp(join(tmpdir(),'augment-media-lifecycle-'));let web:Awaited<ReturnType<typeof startWebUI>>|undefined,calls=0;const remove=MediaStore.prototype.remove;
 try{await initializeData(root,dataRoot);await writeFile(join(dataRoot,'config/augment.toml'),'[onboarding]\nfirst_run=false\n[skill_learning]\nforeground=false\nbackground=false\n');await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nremember=true\n');await writeFile(join(dataRoot,'config/webui.toml'),'bind="127.0.0.1"\n');const options={root,dataRoot,port:0,config:parseConfig({}),providerFactory:()=>({async next(){calls++;return {kind:'reply' as const,message:'text fixture'};}})};web=await startWebUI(options);
 const req=(path:string,value?:unknown,method='POST',cookie='')=>fetch(web!.url+path,{method:value===undefined?'GET':method,headers:{Cookie:cookie,Origin:web!.url,'Content-Type':'application/json'},...(value===undefined?{}:{body:JSON.stringify(value)})});
 const password=(await readFile(web.passwordFile,'utf8')).trim(),login=await req('/api/login',{password}),cookie=login.headers.get('set-cookie')!.split(';')[0];const chat=await (await req('/api/sessions',{title:'Lifecycle'},'POST',cookie)).json() as any,path='/api/sessions/'+chat.id;const image=await sharp({create:{width:4,height:4,channels:3,background:'red'}}).png().toBuffer();const response=await fetch(web.url+path+'/uploads',{method:'POST',headers:{Cookie:cookie,Origin:web.url,'Content-Type':'image/png'},body:image});assert.equal(response.status,201);const upload=await response.json() as any;
 assert.equal((await req(path+'/draft',{revision:0,text:'unsent',images:[upload.id]},'POST',cookie)).status,200);assert.equal((await req(path+'/turn',{message:'',images:[upload.id],draftRevision:1},'POST',cookie)).status,422);assert.equal(calls,0);assert.deepEqual(await new RememberStore(dataRoot).load(chat.id),[]);assert.equal((await (await req(path+'/draft',undefined,'GET',cookie)).json() as any).text,'unsent');
 assert.equal((await req(path+'/draft',{revision:1,text:'bad count',images:Array.from({length:5},()=>crypto.randomUUID())},'POST',cookie)).status,400);assert.equal((await req(path+'/media/'+upload.id,undefined,'GET',cookie+'bad')).status,401);
 // Native transcript must actually disappear even when later blob disposal fails.
 let failed=false;MediaStore.prototype.remove=async function(chat,id){if(!failed){failed=true;throw Error('fixture storage interruption');}return remove.call(this,chat,id);};
 const deletion=await req(path,{confirm:chat.id,revision:0,draftRevision:1},'DELETE',cookie);assert.equal(deletion.status,500);assert.equal((await req(path,undefined,'GET',cookie)).status,409);const pending=JSON.parse(await readFile(join(dataRoot,'memory/webui',chat.id+'.json'),'utf8'));assert.equal(pending.deleting,true);assert.deepEqual(await new RememberStore(dataRoot).load(chat.id),[]);
 await web.close();MediaStore.prototype.remove=remove;web=await startWebUI(options);assert.equal((await req(path,undefined,'GET',cookie)).status,404);await assert.rejects(stat(join(dataRoot,'memory/webui',chat.id+'.json')));await assert.rejects(new MediaStore(dataRoot).get(chat.id,upload.id));assert.equal(calls,0);
 const last=await (await req('/api/sessions',{title:'Empty'},'POST',cookie)).json() as any;assert.equal((await req('/api/sessions/'+last.id,{confirm:last.id,revision:0,draftRevision:0},'DELETE',cookie)).status,200);assert.equal((await (await req('/api/sessions',undefined,'GET',cookie)).json() as any).sessions.length,0);
 await web.close();await writeFile(join(dataRoot,'config/mods.toml'),'[mods]\nremember=false\n');web=await startWebUI(options);const transient=await (await req('/api/sessions',{title:'No silent ephemeral images'},'POST',cookie)).json() as any;const imageResponse=await fetch(web.url+'/api/sessions/'+transient.id+'/uploads',{method:'POST',headers:{Origin:web.url,Cookie:cookie,'Content-Type':'image/png'},body:image});const transientImage=await imageResponse.json() as any;const unavailable=await req('/api/sessions/'+transient.id+'/turn',{message:'',images:[transientImage.id]},'POST',cookie);assert.equal(unavailable.status,422);assert.match((await unavailable.json() as any).error,/conversation store/);assert.equal(calls,0);
 }finally{MediaStore.prototype.remove=remove;await web?.close();await rm(dataRoot,{recursive:true,force:true});}
});
test('conversation deletion removes prepared native review receipts as well as captured evidence, without erasing other origins',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-media-reviews-'));try{receipts(root,'target');const db=new DatabaseSync(join(root,'memory/skill-learning.db'));const start=(await readFile(`/proc/${process.pid}/stat`,'utf8')).split(') ').at(-1)!.split(' ')[19];
 for(const session of ['target','other']){db.prepare('INSERT INTO prepared VALUES(?,?,?,?)').run(session,process.pid,start,JSON.stringify({id:session,session,name:'fixture-skill',revision:'fixture',summary:'fixture',action:'Created',at:'fixture',source:'background'}));db.prepare('INSERT INTO counters VALUES(?,1)').run(session);db.prepare('INSERT INTO evidence(session,key,entry) VALUES(?,?,?)').run(session,'fixture','fixture text');db.prepare('INSERT INTO coverage(session) VALUES(?)').run(session);}db.close();await removeConversationReviews(root,'target');const check=new DatabaseSync(join(root,'memory/skill-learning.db'));try{assert.equal(check.prepare('SELECT COUNT(*) AS n FROM prepared WHERE id=?').get('target')!.n,0);assert.equal(check.prepare('SELECT COUNT(*) AS n FROM prepared WHERE id=?').get('other')!.n,1);for(const table of ['counters','evidence','coverage']){assert.equal(check.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE session=?`).get('target')!.n,0);assert.equal(check.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE session=?`).get('other')!.n,1);}}finally{check.close();}
 }finally{await rm(root,{recursive:true,force:true});}
});
