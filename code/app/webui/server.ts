import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, writeFile, mkdir, rename, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { receipts, closeReviews, scheduleReviews } from "../skill-learning.ts";
import { Agent } from '../agent.ts';
import { Skills } from '../skills.ts';
import { Tools } from '../tools.ts';
import { Sessions } from '../session.ts';
import { SessionGate } from '../a2a-session-gate.ts';
import { loadPersonality } from '../personality.ts';
import { loadGuidance, loadHarness } from '../harness.ts';
import { createProvider } from '../providers/index.ts';
import type { Config } from '../config.ts';
import { loadConfig } from '../config.ts';
import { loadWebUIConfig, validAuthority } from './config.ts';
import { ownerAuth } from './auth.ts';
import type { Provider, Event } from '../types.ts';
import type { Entry } from '../types.ts';
import { projectActivity } from './activity.ts';
import { messageTime, timedHistory, type MessageTime } from './message-times.ts';
import { parse as parseToml } from '../dependencies/toml.ts';
import {widgetSettings,validateSettings} from './widget-settings.ts';
import {effectSettings,validateEffects} from './effect-settings.ts';
import {ModRegistry,VAULT_INTERFACE_CONFLICT} from '../mods.ts';
import {DiagnosticTrace,safeDiagnosticError} from '../diagnostics.ts';

export const DEFAULT_WEBUI_PORT=9007;
const ID=/^web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_BODY=65536, MAX_SESSIONS=256, MAX_ACTIVE=4;
type Metadata={id:string;title:string;created:string;updated:string;busy:boolean;error:string|null;completed?:number;renamed?:boolean;messageTimes?:MessageTime[]};
type Live={controller:AbortController;promise:Promise<void>;completedBefore:number;messageTimes:MessageTime[];provider?:Provider;history?:Entry[];preview?:string;currentTool?:string;events:{type:string;name?:string;phase?:string}[]};
export type WebUIOptions={root:string;dataRoot:string;config:Config;port?:number;providerFactory?:()=>Provider;mods?:ModRegistry};
export type WebUI={url:string;passwordFile:string;close:()=>Promise<void>};
class HttpError extends Error { status:number;constructor(status:number,message:string){super(message);this.status=status;} }
const fail=(status:number,message:string):never=>{throw new HttpError(status,message);};

/** Native private-interface single-owner browser surface, separate from A2A. */
export async function startWebUI(options:WebUIOptions):Promise<WebUI> {
 const {root,dataRoot,config}=options;
 if(config.webui===false)throw new Error('Web UI disabled by configuration');
 const network=await loadWebUIConfig(join(dataRoot,'config'));
 const auth=await ownerAuth(join(dataRoot,'config'),network.sessionSeconds);
 const authorities=new Set(network.allowedHosts);
 const mods=options.mods??new ModRegistry(join(root,'mods'),join(dataRoot,'config'));
 const directory=join(dataRoot,'memory','webui');await mkdir(directory,{recursive:true,mode:0o700});
 const preferences=widgetSettings(directory,new Set(mods.allWidgetIds()));
 const effects=effectSettings(directory);
 const sessions=new Sessions(join(dataRoot,'app','metrics'));
 let lifecycleTools:Tools;
 // One admission queue includes capacity, shared hooks and persistence. A failed
 // hook reserves no session; rejection must not poison subsequent admissions.
 let sessionAdmission:Promise<unknown>=Promise.resolve();
 const metadata=new Map<string,Metadata>(),active=new Map<string,Live>();
 const requests=new Set<Promise<void>>();
 let ready=false,closing=false,url='',lock:DatabaseSync|undefined,gate:SessionGate|undefined,lease:string|undefined;
 // Serialize snapshots per session so rename/admission/completion cannot share a
 // temporary file or publish an older title over a later accepted rename.
 const writes=new Map<string,Promise<void>>();
 const persist=(m:Metadata)=>{const bytes=JSON.stringify(m),target=join(directory,m.id+'.json');const previous=writes.get(m.id)??Promise.resolve();const next=previous.catch(()=>{}).then(async()=>{await writeFile(target+'.tmp',bytes,{mode:0o600});await rename(target+'.tmp',target);});writes.set(m.id,next);void next.finally(()=>{if(writes.get(m.id)===next)writes.delete(m.id);}).catch(()=>{});return next;};
 const assets=new Map<string,[string,string]>([
  ['/',['index.html','text/html; charset=utf-8']],['/admin',['admin.html','text/html; charset=utf-8']],
  ['/assets/ui.css',['ui.css','text/css; charset=utf-8']],['/assets/ui.js',['ui.js','text/javascript; charset=utf-8']],
  ['/assets/reveal.js',['reveal.js','text/javascript; charset=utf-8']],['/assets/dock.js',['dock.js','text/javascript; charset=utf-8']],['/?edit-layout',['index.html','text/html; charset=utf-8']],
  ['/assets/markdown.js',['markdown.js','text/javascript; charset=utf-8']],['/assets/widgets.js',['widgets.js','text/javascript; charset=utf-8']],
  ['/assets/logo.png',['logo.png','image/png']],
  ['/login',['login.html','text/html; charset=utf-8']],
  ['/assets/login.js',['login.js','text/javascript; charset=utf-8']],
 ]);
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"};
 const send=(res:ServerResponse,status:number,value:unknown)=>{if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',...headers});res.end(JSON.stringify(value));}};
 async function body(req:IncomingMessage):Promise<Record<string,unknown>> {
  if(req.headers.origin!==`http://${req.headers.host}`||req.headers['content-type']!=='application/json')fail(403,'Same-origin JSON required');
  if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')fail(403,'Same-origin request required');
  if(Number(req.headers['content-length']??0)>MAX_BODY)fail(413,'Request too large');
  let length=0;const chunks:Buffer[]=[];
  for await(const chunk of req){length+=chunk.length;if(length>MAX_BODY)fail(413,'Request too large');chunks.push(chunk);}
  let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{fail(400,'Invalid JSON');}
  if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'JSON object required');
  return value as Record<string,unknown>;
 }
 const loadHistory=async(id:string)=>{
  return sessions.load(id);
 };
 const visibleMetadata=(m:Metadata)=>{const {messageTimes,...visible}=m;return {...visible,busy:active.has(m.id),completed:active.get(m.id)?.completedBefore??m.completed??0};};
 const details=async(m:Metadata)=>{const live=active.get(m.id),history=await loadHistory(m.id);return {...visibleMetadata(m),skillChanges:receipts(dataRoot,m.id),history:timedHistory(history,live?live.messageTimes:m.messageTimes),preview:live?.preview??null,events:live?.events??[],activity:projectActivity(live?.history??history),currentTool:live?.currentTool??null};};
 async function run(m:Metadata,message:string,live:Live):Promise<void> {
  let successful=false;
  const check=()=>{if(live.controller.signal.aborted)throw new Error('Turn interrupted. Completed actions are not undone.');};
  try {
   const harness=await loadHarness(join(root,'app','prompts','harness.md'));
   const compactionHarness=await loadHarness(join(root,'app','prompts','compaction.md'));
   const reviewHarness=await loadHarness(join(root,'app/prompts/skill-review-harness.md'));
   const original=options.providerFactory?.()??createProvider(config.provider,{harness,compactionHarness});
   live.provider=original;check();const readyTrace=new DiagnosticTrace(await lifecycleTools.diagnostics(),{sessionId:m.id,providerId:randomUUID()}),providerKind=options.providerFactory?'fixture':config.provider.type==='openai-compatible'?'http':'codex',readyStarted=performance.now();readyTrace.emit('provider_ready_started',{providerKind});try{await original.ready?.();readyTrace.emit('provider_ready_completed',{providerKind,durationMs:performance.now()-readyStarted});}catch(error){readyTrace.emit('provider_ready_failed',{providerKind,durationMs:performance.now()-readyStarted,error:safeDiagnosticError(error)});throw error;}check();
   // Onboarding is mutable lifecycle state, unlike restart-only runtime settings.
   const onboarding=(await loadConfig(join(dataRoot,'config','augment.toml'))).onboarding;
   const tools=new Tools({skills:new Skills(join(dataRoot,'skills'),join(dataRoot,'skills','.revisions')),cwd:join(dataRoot,'workspace'),settings:config.tools,search:config.search,webRead:config.web_read,firstRun:onboarding?.first_run,mods});
   tools.sessionId=m.id;sessions.adapter=await tools.sessionPersistence();
   const originalExecute=tools.execute.bind(tools);
   tools.execute=async(name,args)=>{check();return originalExecute(name,args);};
   const personality=()=>loadPersonality(join(dataRoot,'identity'));
   const history=await loadHistory(m.id);
   if(history.at(-1)?.role!=='user'||history.at(-1)?.content!==message)throw new Error('Admitted input changed; refusing execution');
   const admittedInput=history.pop()!; // Preserve the persisted message ID while Agent.run appends this input exactly once.
   const replies:MessageTime[]=[];
   const agent=new Agent({provider:{async next(input){check();const result=await original.next(input);check();if(result.kind==='reply')replies.push(messageTime(history.length,{role:'assistant',content:result.message},new Date().toISOString()));return result;}},tools,history,personality:await personality(),refreshPersonality:personality,
    reviewFactory:()=>options.providerFactory?.()??createProvider(config.provider,{harness,compactionHarness,dreamHarness:reviewHarness}),
    maxSteps:config.agent?.max_decisions,compactAt:config.context?.compact_at_characters,promptOverhead:Math.max(harness.length,compactionHarness.length),
    runtimeGuidance:{compacted:await loadGuidance(join(root,'app','prompts','runtime','compacted.md')),exhausted:await loadGuidance(join(root,'app','prompts','runtime','decision-limit.md'))},
    onEvent:(event:Event)=>{live.history=agent.history;if(event.type==='reply_preview'){live.preview=event.text.slice(0,64000);return;}live.preview=undefined;if(event.type==='tool_requested')live.currentTool=event.name;if(event.type==='tool_result')live.currentTool=undefined;live.events.push({type:event.type,...('name'in event?{name:event.name}:{}),...('phase'in event?{phase:event.phase}:{})});if(live.events.length>100)live.events.shift();},
   });
   live.history=agent.history;
   // Each admitted input is durable before inference. No automatic replay after restart.
   try{
    const usage=JSON.parse(await readFile(join(dataRoot,'app','metrics',m.id+'.usage.json'),'utf8'));
    if(usage.version!==1||!Array.isArray(usage.runs))throw new Error('Invalid session usage');
    agent.runs=usage.runs;
   }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   const turnStart=agent.history.length;let deliveredSuccessfully=false;
   try {await agent.run(message,admittedInput);check();deliveredSuccessfully=true;successful=!agent.history.slice(turnStart).some(entry=>{if(entry.role!=='tool')return false;try{return JSON.parse(entry.content).ok===false;}catch{return true;}});}
   finally {
    // A provider reply can be withheld by native guards. Only label a reply that
    // actually entered history at that exact position, never an inferred old time.
    const delivered=replies.filter(time=>{const entry=agent.history[time.index];return entry?.role==='assistant'&&messageTime(time.index,entry,time.at).key===time.key;});
    m.messageTimes=[...(m.messageTimes??[]),...delivered];
    await sessions.save(m.id,agent.history,agent.runs);
    tools.frontendDelivery('webui',deliveredSuccessfully?'completed':'failed',deliveredSuccessfully&&delivered.length?agent.history.at(-1)?.content.length:undefined);
   }
  }catch(error){m.error=live.controller.signal.aborted?'Turn interrupted. Completed actions are not undone.':'Turn failed. Inspect conversation and local provider setup before retrying.';}
  finally {
   try{await live.provider?.close?.();}catch{m.error??='Provider shutdown failed; inspect local provider.';}
   m.busy=false;m.updated=new Date().toISOString();
   if(successful&&!m.error)m.completed=live.completedBefore+1;
   try{await persist(m);}catch{m.messageTimes=live.messageTimes;m.completed=live.completedBefore;m.error='History metadata save failed; inspect local storage before retrying.';}
   active.delete(m.id);
  }
 }
 const server=createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},(req,res)=>{
  const pending=(async()=>{
   if(closing)fail(503,'Shutting down');
   // Binding is not admission: recovery and the cooperative owner lease must
   // both succeed before any route can read/create sessions or dispatch work.
   if(!ready)fail(503,'Starting up');
   const host=req.headers.host;
   if(typeof host!=='string'||!validAuthority(host)||!authorities.has(host)||req.rawHeaders.filter((x,i)=>i%2===0&&x.toLowerCase()==='host').length!==1)fail(403,'Invalid Host');
   if(req.headers.origin!==undefined&&req.headers.origin!==`http://${host}`)fail(403,'Invalid Origin');
   if(req.headers['sec-fetch-site']&& !['same-origin','none'].includes(String(req.headers['sec-fetch-site'])))fail(403,'Cross-origin request rejected');
   const path=req.url??'';
   if(path==='/api/login'&&req.method==='POST'){
    if(!auth.allowAttempt(req)){res.setHeader('Retry-After','60');fail(429,'Too many sign-in attempts; try again later');}
    const value=await body(req);
    if(Object.keys(value).some(k=>k!=='password')||typeof value.password!=='string'||!value.password.length||value.password.length>256)fail(400,'Password required');
    const cookie=await auth.login(value.password as string);if(!cookie)fail(401,'Sign-in failed');
    res.setHeader('Set-Cookie',cookie!);send(res,200,{ok:true});return;
   }
   const authenticated=auth.authenticated(req);
   if(!authenticated&&!['/login','/assets/login.js','/assets/ui.css','/assets/logo.png'].includes(path)){
    if(req.method==='GET'&&(path==='/'||path==='/admin')){res.writeHead(302,{...headers,Location:'/login'});res.end();return;}
    fail(401,'Sign in required');
   }
   if(path==='/api/logout'&&req.method==='POST'){
    const value=await body(req);if(Object.keys(value).length)fail(400,'No fields expected');
    res.setHeader('Set-Cookie',auth.logout(req));send(res,200,{ok:true});return;
   }
   if(req.method==='GET'&&assets.has(path)){
    const [file,type]=assets.get(path)!;let bytes:Buffer|string=await readFile(join(import.meta.dirname,'assets',file));if(type.startsWith('text/html')&&authenticated){const e=await effects.get();bytes=bytes.toString().replace('<body','<body data-effects-enabled="'+e.enabled+'" data-effects-preset="'+e.preset+'" data-effects-duration="'+e.duration+'"');}res.writeHead(200,{'Content-Type':type,...headers});res.end(bytes);return;
   }
   if(path==='/api/admin'&&req.method==='GET'){send(res,200,{webui:true,port:Number(new URL(url).port),bind:network.bind,sessions:metadata.size,activeTurns:active.size,maxConcurrentTurns:MAX_ACTIVE,provider:config.provider.type??'codex',model:config.provider.model??null});return;}
   if(path==='/api/mods'){
    if(req.method==='GET'){send(res,200,{restartRequired:true,supportedAugmentVersions:['1.0'],mods:mods.statuses()});return;}
    if(req.method==='POST'){const value=await body(req);if(Object.keys(value).sort().join(',')!=='enabled,id'||typeof value.id!=='string'||typeof value.enabled!=='boolean')fail(400,'Expected mod id and enabled state');try{send(res,200,{restartRequired:true,supportedAugmentVersions:['1.0'],mods:await mods.setEnabled(value.id as string,value.enabled as boolean)});}catch(error){fail(400,error instanceof Error&&error.message===VAULT_INTERFACE_CONFLICT?VAULT_INTERFACE_CONFLICT:'Unknown or invalid mod package');}return;}
   }
   if(path==='/api/mod-widgets'&&req.method==='GET'){send(res,200,{widgets:mods.widgets()});return;}
   if((path==='/api/backchatter'||path.startsWith('/api/backchatter?'))&&req.method==='GET'){
    const query=new URL(path,'http://local').searchParams;if([...query.keys()].some(k=>!['before','limit','taskId'].includes(k))||[...query.keys()].some(k=>query.getAll(k).length!==1))fail(400,'Invalid communication query');
    if(query.has('limit')&&!/^\d{1,3}$/.test(query.get('limit')!))fail(400,'Invalid communication range');
    if(query.has('before')&&!/^[A-Za-z0-9_-]{1,256}$/.test(query.get('before')!))fail(400,'Invalid communication cursor');
    try{const result=await mods.extension('webCommunication',lifecycleTools,query);if(result===undefined)fail(404,'Communication mod unavailable');send(res,200,result);}catch{fail(400,'Communication view unavailable or invalid range');}return;
   }
   if(path==='/api/effects'){
    if(req.method==='GET'){send(res,200,await effects.get());return;}
    if(req.method==='POST'){const value=await body(req);try{validateEffects(value);}catch{fail(400,'Invalid text effects');}try{send(res,200,await effects.save(value));}catch(error){if((error as {status?:number}).status===409)fail(409,(error as Error).message);throw error;}return;}
   }
   if(path==='/api/widgets'){
    if(req.method==='GET'){send(res,200,await preferences.get());return;}
    if(req.method==='POST'){const value=await body(req);try{validateSettings(value,new Set(mods.allWidgetIds()));}catch{fail(400,'Invalid widget settings');}try{send(res,200,await preferences.save(value));}catch(error){if((error as {status?:number}).status===409)fail(409,(error as Error).message);throw error;}return;}
   }
   if(path==='/api/self'&&req.method==='GET'){
    // Only this installation's configured identity: no peer discovery or access.
    const value=await mods.extension('webIdentity',lifecycleTools);send(res,200,value??{id:'Augment',agents:[{id:'Augment',self:true}]});return;
   }
   if(path==='/api/sessions'){
    if(req.method==='GET'){send(res,200,{sessions:[...metadata.values()].map(visibleMetadata).sort((a,b)=>b.updated.localeCompare(a.updated))});return;}
    if(req.method==='POST'){
     const value=await body(req);
     if(Object.keys(value).some(k=>k!=='title')||typeof value.title!=='string'||!value.title.trim()||value.title.length>80)fail(400,'Title must contain 1–80 characters');
     const admission=sessionAdmission.catch(()=>{}).then(async()=>{
      if(closing)fail(503,'Shutting down');
      if(metadata.size>=MAX_SESSIONS)fail(409,'Session limit reached');
      await lifecycleTools.lifecycle('new');
      const now=new Date().toISOString();const m:Metadata={id:'web-'+randomUUID(),title:(value.title as string).trim(),created:now,updated:now,busy:false,error:null};
      metadata.set(m.id,m);
      try {await sessions.save(m.id,[]);await persist(m);}catch(error){metadata.delete(m.id);throw error;}
      return m;
     });
     sessionAdmission=admission;
     const m=await admission;
     send(res,201,m);return;
    }
   }
   const match=/^\/api\/sessions\/([^/]+)(?:\/(turn|interrupt|rename))?$/.exec(path);
   if(!match||!ID.test(match[1])||!metadata.has(match[1]))fail(404,'Not found');
   const m=metadata.get(match![1])!;
   if(!match![2]&&req.method==='GET'){send(res,200,await details(m));return;}
   if(req.method==='POST'&&match![2]){
    const value=await body(req);
    if(match![2]==='rename'){
     if(Object.keys(value).some(k=>k!=='title')||typeof value.title!=='string'||!value.title.trim()||value.title.length>80||/[\u0000-\u001f\u007f]/.test(value.title))fail(400,'Title must contain 1–80 characters without control characters');
     const before=m.title,wasRenamed=m.renamed,title=(value.title as string).trim();m.title=title;m.renamed=true;
     try{await persist(m);}catch(error){if(m.title===title){m.title=before;m.renamed=wasRenamed;}throw error;}
     send(res,200,{id:m.id,title:m.title});return;
    }
    if(match![2]==='interrupt'){
     if(Object.keys(value).length)fail(400,'No fields expected');
     active.get(m.id)?.controller.abort();send(res,202,{interrupted:active.has(m.id),note:'Stops between model/tool calls; completed actions are not undone.'});return;
    }
    if(Object.keys(value).some(k=>k!=='message')||typeof value.message!=='string'||!value.message.trim()||value.message.length>16000)fail(400,'Message must contain 1–16000 characters');
    if(active.has(m.id)||active.size>=MAX_ACTIVE)fail(409,'Session busy or turn capacity reached');
    const live:Live={controller:new AbortController(),promise:Promise.resolve(),completedBefore:m.completed??0,messageTimes:m.messageTimes??[],events:[]};active.set(m.id,live);m.busy=true;m.error=null;
    let admitted!:()=>void,rejected!:(error:unknown)=>void;
    const admission=new Promise<void>((resolve,reject)=>{admitted=resolve;rejected=reject;});
    live.promise=(async()=>{
     try{
      await persist(m);
      const history=await loadHistory(m.id);
      if(!history.length&&!m.renamed&&m.title==='New conversation')m.title=(value.message as string).trim().replace(/\s+/g,' ').slice(0,80);
      const entry:Entry={role:'user',content:value.message as string};
      const time=messageTime(history.length,entry,new Date().toISOString());
      history.push(entry);await sessions.save(m.id,history);
      m.messageTimes=[...(m.messageTimes??[]),time];await persist(m);live.messageTimes=m.messageTimes;
      admitted();await run(m,value.message as string,live);
     }catch(error){m.busy=false;m.error='Unable to save turn; no automatic replay.';active.delete(m.id);await persist(m).catch(()=>{});rejected(error);}
    })();
    await admission;
    send(res,202,{id:m.id,busy:true});return;
   }
   fail(404,'Not found');
  })().catch(error=>{send(res,error instanceof HttpError?error.status:500,{error:error instanceof HttpError?error.message:'Local request failed'});req.resume();});
  requests.add(pending);void pending.finally(()=>requests.delete(pending));
 });
 server.maxConnections=64;server.keepAliveTimeout=1000;
 try {
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(options.port??DEFAULT_WEBUI_PORT,network.bind,()=>{server.off('error',reject);resolve();});});
  const address=server.address();if(!address||typeof address==='string')throw Error('No listener address');url=`http://${network.bind}:${address.port}`;
  authorities.add(`${network.bind}:${address.port}`);
  // Separate OS-released writer lock; never take or delete the A2A service lock.
  lock=new DatabaseSync(join(directory,'owner-lock.db'));lock.exec('PRAGMA busy_timeout=100; BEGIN IMMEDIATE');
  for(const file of await readdir(directory))if(ID.test(file.replace(/\.json$/,''))&&file.endsWith('.json')){
   if(metadata.size>=MAX_SESSIONS)throw Error('Too many web sessions');
   const m=JSON.parse(await readFile(join(directory,file),'utf8')) as Metadata;
   if(m.id+'.json'!==file||typeof m.title!=='string'||m.title.length>80||typeof m.updated!=='string'||typeof m.created!=='string')throw Error('Invalid web session metadata');
   if(m.busy){m.busy=false;m.error='Previous process stopped during a turn. Effects may be incomplete; inspect history before retrying.';await persist(m);}
   metadata.set(m.id,m);
  }
  gate=new SessionGate(dataRoot);lease=gate.enterOwner();
  // No executable package state before bind, exclusive writer, recovery and
  // cooperative ownership all succeed. Hook failure uses the same cleanup.
  lifecycleTools=new Tools({skills:new Skills(join(dataRoot,'skills'),join(dataRoot,'skills','.revisions')),cwd:join(dataRoot,'workspace'),settings:config.tools,search:config.search,webRead:config.web_read,firstRun:config.onboarding?.first_run,mods});
  await lifecycleTools.lifecycle('launch');
  sessions.adapter=await lifecycleTools.sessionPersistence();
 }catch(error){
  closing=true;
  const stopped=new Promise<void>(resolve=>server.close(()=>resolve()));
  server.closeAllConnections();await Promise.allSettled([...requests]);await stopped;
  // No work/provider can exist before ready. Never remove another owner's lease
  // or the inbound worker that may have caused enterOwner() to reject startup.
  auth.close();if(lease)gate?.leaveOwner(lease);gate?.close();lock?.close();throw error;
 }
 let closePromise:Promise<void>|undefined;
 ready=true;
 scheduleReviews({tools:lifecycleTools,session:'',history:[],factory:()=>{
  if(options.providerFactory)return options.providerFactory();
  let provider:Provider|undefined;
  return {async next(input){
   const [harness,compactionHarness,dreamHarness]=await Promise.all(['harness.md','compaction.md','skill-review-harness.md'].map(name=>loadHarness(join(root,'app/prompts',name))));
   if(input.signal?.aborted)throw Error('Review cancelled.');
   provider=createProvider(config.provider,{harness,compactionHarness,dreamHarness});return provider.next(input);
  },async close(){await provider?.close?.();}};
 },notice:()=>{},failure:()=>{}});
 const communicationSync=await mods.extension<{close():Promise<void>}>("webSync",lifecycleTools);
 return {url,passwordFile:auth.passwordFile,close(){return closePromise??=(async()=>{
  closing=true;await communicationSync?.close();const stopped=new Promise<void>(resolve=>server.close(()=>resolve()));
  // Browsers may preconnect without sending any HTTP headers. Idle HTTP cleanup
  // alone leaves those sockets alive until the header timeout (and delays exit).
  server.closeAllConnections();await Promise.allSettled([...requests]);
  for(const live of active.values())live.controller.abort();
  await Promise.allSettled([...active.values()].map(l=>l.provider?.close?.()));
  await Promise.allSettled([...active.values()].map(l=>l.promise));await stopped;
  await closeReviews(dataRoot);
  auth.close();if(lease)gate?.leaveOwner(lease);gate?.close();lock?.exec('ROLLBACK');lock?.close();
 })();}};
}
