import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, writeFile, mkdir, rename, readdir, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { receipts, closeReviews, scheduleReviews, removeConversationReviews,activeReviews } from "../skill-learning.ts";
import {MediaStore,MediaError,MAX_IMAGE,mediaDirectives, type MediaInfo} from './media.ts';
import { Agent } from '../agent.ts';
import { turnFailureMessage } from '../providers/failure.ts';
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
import {presentation} from './presentation.ts';
import {loadPersonalName} from '../personal-name.ts';
import type { Provider, Event } from '../types.ts';
import type { Entry } from '../types.ts';
import { projectActivity,skillActivity,ActivityStore } from './activity.ts';
import {configuration} from './configuration.ts';
import {adminSettings} from './admin-settings.ts';
import { messageTime, timedHistory, type MessageTime } from './message-times.ts';
import { parse as parseToml } from '../dependencies/toml.ts';
import {memoryMap} from './memory-map.ts';
import {widgetSettings,validateSettings} from './widget-settings.ts';
import {effectSettings,validateEffects} from './effect-settings.ts';
import {ModRegistry} from '../mods.ts';
import {DiagnosticTrace,safeDiagnosticError} from '../diagnostics.ts';
import {conversationUsage,contextSamples,type RunUsage} from '../usage.ts';
import {processJobs} from '../managed-process.ts';
import {privateEntry} from './private-entry.ts';

export const DEFAULT_WEBUI_PORT=9007;
const ID=/^web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_BODY=65536, MAX_SESSIONS=256, MAX_ACTIVE=4;
type Steering={entry:Entry;at:string;index?:number};
type Metadata={steering?:Steering[];id:string;title:string;created:string;updated:string;busy:boolean;error:string|null;completed?:number;renamed?:boolean;archived?:boolean;pinned?:boolean;revision?:number;draft?:string;draftImages?:string[];draftRevision?:number;stateRevision?:number;ownerRequired?:boolean;recorded?:boolean;messageTimes?:MessageTime[];deleting?:boolean};
type Live={stopped?:boolean;privateEntry:ReturnType<typeof privateEntry>;controller:AbortController;promise:Promise<void>;completedBefore:number;messageTimes:MessageTime[];lease?:string;provider?:Provider;history?:Entry[];runs?:RunUsage[];preview?:string;currentTool?:string;events:{type:string;name?:string;phase?:string}[]};
export type WebUIOptions={root:string;dataRoot:string;config:Config;modelOverride?:string;port?:number;providerFactory?:()=>Provider;mods?:ModRegistry};
export type WebUI={url:string;passwordFile:string;drain:()=>Promise<void>;close:()=>Promise<void>};
class HttpError extends Error { status:number;constructor(status:number,message:string){super(message);this.status=status;} }
function fail(status:number,message:string):never{throw new HttpError(status,message);}
const isInterrupt=(req:IncomingMessage)=>req.method==='POST'&&/^\/api\/sessions\/web-[0-9a-f-]+\/(interrupt|private-entry)$/.test(req.url??'');

/** Native private-interface single-owner browser surface, separate from A2A. */
export async function startWebUI(options:WebUIOptions):Promise<WebUI> {
 const {root,dataRoot}=options;let appliedConfig=options.config,config=options.modelOverride?{...appliedConfig,provider:{...appliedConfig.provider,model:options.modelOverride}}:appliedConfig;
 if(config.webui===false)throw new Error('Web UI disabled by configuration');
 const network=await loadWebUIConfig(join(dataRoot,'config'));
 const auth=await ownerAuth(join(dataRoot,'config'),network.sessionSeconds);
 let passwordRequired=network.passwordRequired;
 const authorities=new Set(network.allowedHosts);
 let mods=options.mods??new ModRegistry(join(root,'mods'),join(dataRoot,'config'));
 const directory=join(dataRoot,'memory','webui');await mkdir(directory,{recursive:true,mode:0o700});
 const activityStore=new ActivityStore(join(directory,'activity.db'));
 const saveSkillActivity=(session:string,receipt:Parameters<typeof skillActivity>[0])=>activityStore.appendOnce(session,skillActivity(receipt));
 const saveReviewFailure=(failure:import('../review-diagnostics.ts').ReviewFailure)=>{const session=failure.session||'__system__';activityStore.save(session,[...activityStore.get(session),{id:randomUUID(),name:'Background skill review',input:'',output:failure.message,status:'failed'}]);};
 const settings=configuration(root,dataRoot,{draft:true});
 const runtime={revision:0,state:'ready',error:null as string|null,pendingReasons:[] as string[]};let reload:Promise<void>|undefined;
 let runtimeTrace=new DiagnosticTrace();
 const reportRuntime=(reason:'startup'|'observe'|'apply',error?:unknown)=>runtimeTrace.emit('runtime_state',{status:runtime.state,reason,runtimeRevision:runtime.revision,activeTurns:active.size,mainSettingsChanged:runtime.pendingReasons.includes('main_settings_changed'),toolSettingsChanged:runtime.pendingReasons.includes('tool_settings_changed'),modChoicesChanged:runtime.pendingReasons.includes('mod_choices_changed'),invalidSavedSettings:runtime.pendingReasons.includes('invalid_saved_settings'),...(error?{error:safeDiagnosticError(error)}:{})});
 // Presentation, onboarding and Clock's confirmed timezone are read live.
 // In particular, Clock may migrate a valid legacy timezone during launch;
 // it is not a stale provider/registry input requiring runtime replacement.
 const fingerprint=(value:Config)=>{const {terminal,agent_name,onboarding,user_timezone,...settings}=value;return JSON.stringify(settings,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);};
 // Native ToolRegistry snapshots per-tool TOML at construction. Those settings
 // must participate in Apply, not just augment.toml and mod enablement.
 const toolConfiguration=async(tools:Tools)=>{
  const files=[];for(const name of tools.registry.names().sort())files.push([name,createHash('sha256').update(await readFile(join(dataRoot,'config',name+'.toml'))).digest('hex')]);return JSON.stringify(files);
 };
 let appliedTools='',observedTools='';
 async function refreshRuntime(){
  if(runtime.state==='reloading'||runtime.state==='failed')return;
  let error:string|null=null,toolInputs=observedTools;const reasons:string[]=[];
  try{toolInputs=await toolConfiguration(lifecycleTools);const saved=await loadConfig(join(dataRoot,'config/augment.toml'));
   if(fingerprint(saved)!==fingerprint(appliedConfig))reasons.push('main_settings_changed');
   if(toolInputs!==appliedTools)reasons.push('tool_settings_changed');
   if(mods.statuses().some(m=>m.pendingRestart))reasons.push('mod_choices_changed');
  }catch{reasons.push('invalid_saved_settings');error='Saved settings are invalid or unavailable. Repair configuration and use Save changes before sending work.';}
  const state=reasons.length?'pending':'ready';
  if(runtime.state!==state||runtime.error!==error||toolInputs!==observedTools||JSON.stringify(runtime.pendingReasons)!==JSON.stringify(reasons)){runtime.state=state;runtime.error=error;runtime.pendingReasons=reasons;observedTools=toolInputs;runtime.revision++;reportRuntime('observe');}
 }

 const modRevision=()=>createHash('sha256').update(JSON.stringify(mods.statuses().map(m=>[m.id,m.desired]))).digest('hex');
 const drafts=adminSettings(dataRoot,()=>mods.statuses(),()=>settings.draft());
 const preferences=widgetSettings(directory,new Set(mods.allWidgetIds()));
 const effects=effectSettings(directory);
 const appearance=presentation(dataRoot);
 const sessions=new Sessions(join(dataRoot,'app','metrics'));
 const media=new MediaStore(dataRoot),mutating=new Map<string,Promise<void>>();
 const dispose=async(m:Metadata)=>{await removeConversationReviews(dataRoot,m.id);await sessions.remove(m.id);await media.remove(m.id);await media.discardArtifacts(m.id);activityStore.remove(m.id);await writes.get(m.id);await rm(join(directory,m.id+'.json'),{force:true});metadata.delete(m.id);};
 let lifecycleTools:Tools;
 // One admission queue includes capacity, shared hooks and persistence. A failed
 // hook reserves no session; rejection must not poison subsequent admissions.
 let sessionAdmission:Promise<unknown>=Promise.resolve();
 const metadata=new Map<string,Metadata>(),active=new Map<string,Live>();
 const requests=new Set<Promise<void>>();
 let ready=false,closing=false,draining=false,url='',lock:DatabaseSync|undefined,gate:SessionGate|undefined,lease:string|undefined;
 // Serialize snapshots per session so rename/admission/completion cannot share a
 // temporary file or publish an older title over a later accepted rename.
 const writes=new Map<string,Promise<void>>();
 const persist=(m:Metadata)=>{const bytes=JSON.stringify(m),target=join(directory,m.id+'.json');const previous=writes.get(m.id)??Promise.resolve();const next=previous.catch(()=>{}).then(async()=>{await writeFile(target+'.tmp',bytes,{mode:0o600});await rename(target+'.tmp',target);});writes.set(m.id,next);void next.finally(()=>{if(writes.get(m.id)===next)writes.delete(m.id);}).catch(()=>{});return next;};
 const assets=new Map<string,[string,string]>([
  ['/',['index.html','text/html; charset=utf-8']],['/mem-map/',['memory-map.html','text/html; charset=utf-8']],['/assets/memory-map.js',['memory-map.js','text/javascript; charset=utf-8']],['/admin',['admin.html','text/html; charset=utf-8']],
  ['/assets/private-entry.js',['private-entry.js','text/javascript; charset=utf-8']],['/assets/ui.css',['ui.css','text/css; charset=utf-8']],['/assets/ui.js',['ui.js','text/javascript; charset=utf-8']],
  ['/assets/configuration.js',['configuration.js','text/javascript; charset=utf-8']],['/assets/reveal.js',['reveal.js','text/javascript; charset=utf-8']],['/assets/dock.js',['dock.js','text/javascript; charset=utf-8']],['/?edit-layout',['index.html','text/html; charset=utf-8']],
  ['/assets/experience.js',['experience.js','text/javascript; charset=utf-8']],
  ['/assets/markdown.js',['markdown.js','text/javascript; charset=utf-8']],['/assets/widgets.js',['widgets.js','text/javascript; charset=utf-8']],
  ['/assets/pendant.svg',['pendant.svg','image/svg+xml']],
  ['/assets/logo.png',['logo.png','image/png']],
  ['/assets/plex.ttf',['plex.ttf','font/ttf']],['/assets/space.ttf',['space.ttf','font/ttf']],
  ['/login',['login.html','text/html; charset=utf-8']],
  ['/assets/login.js',['login.js','text/javascript; charset=utf-8']],
 ]);
 const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"};
 const send=(res:ServerResponse,status:number,value:unknown)=>{if(!res.destroyed&&!res.writableEnded){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',...headers});res.end(JSON.stringify(value));}};
 async function body(req:IncomingMessage):Promise<Record<string,unknown>> {
  if(req.headers.origin!==`http://${req.headers.host}`||req.headers['content-type']!=='application/json')fail(403,'Same-origin JSON required');
  if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')fail(403,'Same-origin request required');
  if(Number(req.headers['content-length']??0)>MAX_BODY)fail(413,'Request too large');
  let length=0;const chunks:Buffer[]=[];
  for await(const chunk of req){length+=chunk.length;if(length>MAX_BODY)fail(413,'Request too large');chunks.push(chunk);}
  let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));}catch{fail(400,'Invalid JSON');}
  if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'JSON object required');
  if((draining||runtime.state==='reloading')&&!isInterrupt(req)&&req.url!=='/api/logout'&&!req.url?.startsWith('/api/runtime'))fail(503,'Service is draining current work. No new action was accepted.');
  return value as Record<string,unknown>;
 }
 const loadHistory=async(id:string)=>{
  return sessions.load(id);
 };
 const visibleMetadata=(m:Metadata)=>{const {steering,messageTimes,draft,draftImages,draftRevision,deleting,...visible}=m;return {...visible,backgroundReview:activeReviews(dataRoot).includes(m.id),busy:active.has(m.id),completed:active.get(m.id)?.completedBefore??m.completed??0};};
 const details=async(m:Metadata)=>{
  const live=active.get(m.id),history=await loadHistory(m.id),projected=[];
  let usage=conversationUsage([]),samples=contextSamples([]);
  try{if(live?.runs){usage=conversationUsage(live.runs,true);samples=contextSamples(live.runs);}else{const ledger=JSON.parse(await readFile(join(dataRoot,'app','metrics',m.id+'.usage.json'),'utf8'));if(ledger.version!==1||!Array.isArray(ledger.runs))throw Error('Invalid usage ledger');usage=conversationUsage(ledger.runs);samples=contextSamples(ledger.runs);}}catch{/* Missing or unreadable counters are unavailable, never zero or estimates. */}
  const queued=(m.steering??[]).filter(item=>item.index===undefined||item.index>=history.length).map(item=>({...item.entry,pendingInput:true}));
  for(const entry of timedHistory([...history,...queued],live?live.messageTimes:m.messageTimes)){
   const images:MediaInfo[]=[],files:MediaInfo[]=[];let missingMedia=0;
   for(const ref of [...(entry.images??[]),...(entry.files??[])])try{const {bytes,...info}=await media.get(m.id,ref.id);(info.mime.startsWith('image/')?images:files).push(info);}catch{missingMedia++;}
   const directives=mediaDirectives(entry.content),delivered=[...images,...files].filter(f=>f.kind==='artifact').length;
   projected.push({...entry,images,files,missingMedia,...(entry.role==='assistant'?{content:directives.text+(directives.paths.length>delivered?'\n\n[Attachment unavailable: output must be a supported file in this conversation’s artifact directory.]':'')}: {})});
  }
  if(!activityStore.get(m.id).length){const reconstructed=projectActivity(live?.history??history);if(reconstructed.length)activityStore.save(m.id,reconstructed);}
  const skillChanges=receipts(dataRoot,m.id);
  for(const receipt of skillChanges)saveSkillActivity(m.id,receipt);
  const managed=processJobs(dataRoot,m.id).map(job=>({id:'process:'+job.id,name:'Run Command job '+job.id,input:'',output:job.state+': '+(job.error??job.progress??'')+(job.result?'\n'+job.result.stdout+'\n'+job.result.stderr:''),status:['queued','running'].includes(job.state)?'requested':job.state==='succeeded'?'completed':'failed'}));
  return {...visibleMetadata(m),usage,samples,skillChanges,history:projected,preview:live?.preview?mediaDirectives(live.preview).text:null,events:live?.events??[],activity:[...activityStore.get('__system__'),...(activityStore.get(m.id).length?activityStore.get(m.id):projectActivity(live?.history??history)),...managed],runtime:{...runtime},stateRevision:m.stateRevision??0,ownerAction:m.ownerRequired?'Private vault entry was unavailable. Use the native private form, never chat, to enter credentials. No private entry is automatically replayed.':null,state:live?(live.controller.signal.aborted?'stopping':'working'):m.ownerRequired?'waiting-owner':m.error?'failed':'ready',currentTool:live?.currentTool??null};
 };
 // Transfer durably queued owner input only at a settled Agent boundary. Journal
 // positions before the history write so restart can finish it without duplicates.
 async function flushSteering(m:Metadata):Promise<string|undefined>{
  const queued=m.steering??[];if(!queued.length)return;
  const history=await loadHistory(m.id);
  for(const item of queued){item.index??=history.length;if(item.index===history.length)history.push(item.entry);else if(history[item.index]?.role!=='user'||history[item.index]?.content!==item.entry.content)throw Error('Steering history changed; inspect before retrying');}
  await persist(m);await sessions.save(m.id,history);
  for(const item of queued){const time=messageTime(item.index!,history[item.index!],item.at);if(!m.messageTimes?.some(t=>t.index===time.index))m.messageTimes=[...(m.messageTimes??[]),time];}
  m.steering=[];try{await persist(m);}catch(error){m.steering=queued;throw error;}return queued.at(-1)!.entry.content;
 }
 async function run(m:Metadata,message:string,live:Live):Promise<void>{
  let successful=false,unlock:(()=>void)|undefined;
  try{
   for(;;){
    live.messageTimes=m.messageTimes??[];
    successful=await runSegment(m,message,live);
    // Share the mutation queue with Send/Stop: completion cannot overtake a
    // durably admitted correction, nor start inference before its save settles.
    const previous=mutating.get(m.id)??Promise.resolve();let release!:()=>void;
    const boundary=new Promise<void>(resolve=>release=resolve);mutating.set(m.id,boundary);await previous;
    unlock=()=>{release();if(mutating.get(m.id)===boundary)mutating.delete(m.id);};
    const next=await flushSteering(m);
    if(live.stopped)m.error='Turn interrupted. Completed actions are not undone.';
    if(!next||live.stopped||closing)break;
    message=next;m.error=null;m.ownerRequired=false;live.preview=undefined;live.currentTool=undefined;
    live.controller=new AbortController();live.privateEntry=privateEntry(live.controller.signal);
    unlock();unlock=undefined;
   }
  }catch{m.error='Unable to save steering; admitted messages retained for recovery. No automatic replay.';}
  finally{
   m.busy=false;m.stateRevision=(m.stateRevision??0)+1;m.updated=new Date().toISOString();
   if(successful&&!m.error)m.completed=live.completedBefore+1;
   try{await persist(m);}catch{m.messageTimes=live.messageTimes;m.completed=live.completedBefore;m.error='History metadata save failed; inspect local storage before retrying.';}
   active.delete(m.id);if(live.lease)gate?.leaveOwner(live.lease);unlock?.();
  }
 }
 async function runSegment(m:Metadata,message:string,live:Live):Promise<boolean> {
  let successful=false;
  let turnTools:Tools|undefined;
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
   tools.frontendTurnBoundary=true;turnTools=tools;tools.sessionId=m.id;sessions.adapter=await tools.sessionPersistence();
   tools.privateInteraction=async(_work,prompt)=>{check();if(!prompt)throw Error('Unsupported private prompt');return live.privateEntry.ask(prompt);};
   const originalExecute=tools.execute.bind(tools);
   tools.execute=async(name,args)=>{check();const call={role:'assistant' as const,content:JSON.stringify({kind:'tool',tool:name,arguments:args})};const prior=activityStore.get(m.id),row=projectActivity([call])[0];row.id=randomUUID();activityStore.save(m.id,[...prior,row]);try{const result=await originalExecute(name,args);if(!result.ok&&result.error?.startsWith('Private entry requires'))m.ownerRequired=true;const evidence=projectActivity([call,{role:'tool',content:JSON.stringify({name,...result})}])[0];activityStore.save(m.id,activityStore.get(m.id).map(r=>r.id===row.id?{...evidence,id:row.id}:r));return result;}catch(error){activityStore.save(m.id,activityStore.get(m.id).map(r=>r.id===row.id?{...row,status:'failed',output:'Operation failed. Inspect state before retrying.'}:r));throw error;}};
   const personality=()=>loadPersonality(join(dataRoot,'identity'));
   const history=await loadHistory(m.id);
   if(history.at(-1)?.role!=='user'||history.at(-1)?.content!==message)throw new Error('Admitted input changed; refusing execution');
   const admittedInput=history.pop()!; // Preserve the persisted message ID while Agent.run appends this input exactly once.
   const replies:MessageTime[]=[];
   const artifactRoot=media.artifactRoot(m.id);await mkdir(artifactRoot,{recursive:true,mode:0o700});
   const deliver=async(message:string)=>{const outputs:MediaInfo[]=[];for(const path of mediaDirectives(message).paths.slice(0,8))try{outputs.push(await media.capture(m.id,path));}catch{/* Failed output is projected as unavailable, never a host-file link. */}const refs=(image:boolean)=>outputs.filter(f=>f.mime.startsWith('image/')===image).map(f=>({id:f.id,chat:m.id}));return {images:refs(true),files:refs(false)};};
   const agent=new Agent({provider:{async next(input){check();const result=await original.next({...input,instructions:input.instructions+'\nWeb delivery: create downloadable output only inside '+artifactRoot+'. Full-line MEDIA:/absolute/path or FILE:/absolute/path requests a validated owned delivery. Never claim successful image perception if image input is unavailable.'});check();if(result.kind==='reply'){replies.push(messageTime(history.length,{role:'assistant',content:result.message},new Date().toISOString()));const output=await deliver(result.message);return {...result,...(output.images.length?{images:output.images}:{}),...(output.files.length?{files:output.files}:{})};}return result;}},tools,history,personality:await personality(),refreshPersonality:personality,
    reviewFactory:()=>options.providerFactory?.()??createProvider(config.provider,{harness,compactionHarness,dreamHarness:reviewHarness}),
    surface:'WebUI',maxSteps:config.agent?.max_decisions,compactAt:config.context?.compact_at_characters,promptOverhead:Math.max(harness.length,compactionHarness.length),
    runtimeGuidance:{compacted:await loadGuidance(join(root,'app','prompts','runtime','compacted.md')),exhausted:await loadGuidance(join(root,'app','prompts','runtime','decision-limit.md'))},
    onEvent:(event:Event)=>{live.history=agent.history;if(event.type==='process_status')return;if(event.type==='skill_change'){if(event.receipt)saveSkillActivity(event.session||m.id,event.receipt);else if(event.failure){const session=event.session||m.id;activityStore.save(session,[...activityStore.get(session),{id:randomUUID(),name:'Background skill review',input:'',output:event.text,status:'failed'}]);}}if(event.type==='reply_preview'){live.preview=event.text.slice(0,64000);return;}live.preview=undefined;if(event.type==='tool_requested')live.currentTool=event.name;if(event.type==='tool_result')live.currentTool=undefined;live.events.push({type:event.type,...('name'in event?{name:event.name}:{}),...('phase'in event?{phase:event.phase}:{})});if(live.events.length>100)live.events.shift();},
   });
   live.history=agent.history;
   // Each admitted input is durable before inference. No automatic replay after restart.
   try{
    const usage=JSON.parse(await readFile(join(dataRoot,'app','metrics',m.id+'.usage.json'),'utf8'));
    if(usage.version!==1||!Array.isArray(usage.runs))throw new Error('Invalid session usage');
    agent.runs=usage.runs;
   }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   live.runs=agent.runs;
   const turnStart=agent.history.length;let deliveredSuccessfully=false;
   try {await agent.run(message,admittedInput,live.controller.signal);check();deliveredSuccessfully=true;successful=!agent.history.slice(turnStart).some(entry=>{if(entry.role!=='tool')return false;try{return JSON.parse(entry.content).ok===false;}catch{return true;}});}
   finally {
    // A provider reply can be withheld by native guards. Only label a reply that
    // actually entered history at that exact position, never an inferred old time.
    const delivered=replies.filter(time=>{const entry=agent.history[time.index];return entry?.role==='assistant'&&messageTime(time.index,entry,time.at).key===time.key;});
    m.messageTimes=[...(m.messageTimes??[]),...delivered];
    await sessions.save(m.id,agent.history,agent.runs);
    tools.frontendDelivery('webui',deliveredSuccessfully?'completed':'failed',deliveredSuccessfully&&delivered.length?agent.history.at(-1)?.content.length:undefined);
   }
  }catch(error){m.error=live.controller.signal.aborted?'Turn interrupted. Completed actions are not undone.':turnFailureMessage(error);}
  finally {
   try{await live.provider?.close?.();}catch{m.error??='Provider shutdown failed; inspect local provider.';}
   turnTools?.finishTurn();
  }
  return successful;
 }
 async function applyRuntime(v:{configRevision:unknown;modRevision:unknown}){
     // Failed runtime snapshots are deliberately frozen by refreshRuntime. A
     // retry must pin the current saved tool bytes, not that failed observation.
     const expectedTools=await toolConfiguration(lifecycleTools);
     if(draining||closing||runtime.state==='reloading')fail(409,'Runtime is already draining or reloading');
     if(settings.busy())fail(409,'Finish or cancel provider setup and wait for it to close before applying');
     runtime.state='reloading';runtime.revision++;runtime.error=null;reportRuntime('apply');
     const admitted=[...requests],turns=[...active.values()].map(l=>l.promise);
     // Start on the next event-loop turn: the apply handler must finish before
     // awaiting admitted HTTP mutations. Never abort/replay an admitted tool.
     reload=new Promise<void>(resolve=>setImmediate(resolve)).then(async()=>{
      await Promise.allSettled(admitted);await sessionAdmission;await Promise.allSettled(turns);await Promise.allSettled([...active.values()].map(l=>l.promise));
      if(closing||draining)return;
      lease=gate!.enterOwner('web-runtime');
      if(v.configRevision!==(await settings.get()).revision||v.modRevision!==modRevision()||expectedTools!==await toolConfiguration(lifecycleTools))throw Error('Saved settings changed during drain');
      const next=await loadConfig(join(dataRoot,'config/augment.toml'));
      if(next.webui===false)throw Error('WebUI is disabled; normal service restart required');
      const registry=new ModRegistry(join(root,'mods'),join(dataRoot,'config'));
      if(registry.statuses().some(m=>m.error&&m.desired))throw Error('Invalid selected mod');
      const tools=new Tools({skills:new Skills(join(dataRoot,'skills'),join(dataRoot,'skills/.revisions')),cwd:join(dataRoot,'workspace'),settings:next.tools,search:next.search,webRead:next.web_read,firstRun:next.onboarding?.first_run,mods:registry});
      await closeReviews(dataRoot);await communicationSync?.close();communicationSync=undefined;
      await tools.lifecycle('launch');const adapter=await tools.sessionPersistence();
      // Keep already loaded conversation history visible when Remember is
      // disabled; do not silently persist new history against the owner choice.
      if(!adapter&&sessions.adapter){for(const m of metadata.values()){const history=await sessions.load(m.id);if(history.length){m.recorded=true;await persist(m);}const old:import('../session-persistence.ts').SessionPersistence=sessions.adapter!;sessions.adapter=undefined;await sessions.save(m.id,history);sessions.adapter=old;}}
      if(adapter&&!sessions.adapter){for(const m of metadata.values()){const history=await sessions.load(m.id);if(history.length)await adapter.save(m.id,history,true);}}
      if(expectedTools!==await toolConfiguration(lifecycleTools))throw Error('Native tool settings changed during Apply');
      appliedTools=observedTools=await toolConfiguration(tools);
      appliedConfig=next;config=next;mods=registry;lifecycleTools=tools;sessions.adapter=adapter;
      communicationSync=await mods.extension<{close():Promise<void>}>('webSync',tools);
      startReviews();runtime.state='ready';runtime.pendingReasons=[];runtime.revision++;reportRuntime('apply');
     }).catch(error=>{runtime.state='failed';runtime.pendingReasons=['reload_failed'];runtime.error='Reload failed or inbound work is active. Saved settings were not confirmed effective. Inspect configuration and retry Save changes when work finishes; no work was replayed.';runtime.revision++;reportRuntime('apply',error);}).finally(()=>{if(lease){gate?.leaveOwner(lease);lease=undefined;}});
 }
 const server=createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},(req,res)=>{
  let releaseMutation:(()=>void)|undefined;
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
   const required=(await loadWebUIConfig(join(dataRoot,'config'))).passwordRequired;
   if(required!==passwordRequired){auth.revokeSessions();passwordRequired=required;}
   if(path==='/api/login'&&req.method==='POST'){
    if(!auth.allowAttempt(req)){res.setHeader('Retry-After','60');fail(429,'Too many sign-in attempts; try again later');}
    const value=await body(req);
    if(Object.keys(value).some(k=>k!=='password')||typeof value.password!=='string'||!value.password.length||value.password.length>256)fail(400,'Password required');
    const cookie=await auth.login(value.password as string);if(!cookie)fail(401,'Sign-in failed');
    res.setHeader('Set-Cookie',cookie!);send(res,200,{ok:true});return;
   }
   const authenticated=!passwordRequired||auth.authenticated(req);
   if(!authenticated&&!['/login','/assets/login.js','/assets/ui.css','/assets/pendant.svg','/assets/logo.png','/assets/plex.ttf','/assets/space.ttf'].includes(path)){
    if(req.method==='GET'&&(path==='/'||path==='/admin'||path==='/mem-map/')){res.writeHead(302,{...headers,Location:'/login'});res.end();return;}
    fail(401,'Sign in required');
   }
   if(path==='/api/logout'&&req.method==='POST'){
    const value=await body(req);if(Object.keys(value).length)fail(400,'No fields expected');
    res.setHeader('Set-Cookie',auth.logout(req));send(res,200,{ok:true});return;
   }
   if((draining||runtime.state==='reloading')&&!isInterrupt(req)&&req.method!=='GET'&&!path.startsWith('/api/runtime')&&path!=='/api/logout')fail(503,'Service is draining current work. No new action was accepted.');
   if(req.method==='GET'&&assets.has(path)){
    const [file,type]=assets.get(path)!;let bytes:Buffer|string=await readFile(join(import.meta.dirname,'assets',file));if(type.startsWith('text/html')&&authenticated){const e=await effects.get();bytes=bytes.toString().replace('<body','<body data-effects-enabled="'+e.enabled+'" data-effects-preset="'+e.preset+'" data-effects-duration="'+e.duration+'"');}res.writeHead(200,{'Content-Type':type,...headers});res.end(bytes);return;
   }
   if(path==='/api/settings'){
    if(req.method==='GET'){send(res,200,await drafts.get());return;}
    if(req.method==='POST'){
     const value=await body(req);
     if(settings.busy()||draining||closing||runtime.state==='reloading')fail(409,'Finish provider setup or the current apply before saving. Drafts retained.');
     let saved;try{saved=await drafts.save(value);}catch(error){fail((error as {status?:number}).status??400,(error as Error).message);}
     settings.clearDraft(saved.savedDraftId);saved=await drafts.get(false);
     if(saved.values.passwordRequired!==passwordRequired){auth.revokeSessions();passwordRequired=saved.values.passwordRequired;if(passwordRequired)res.setHeader('Set-Cookie',auth.issueSession());}
     await refreshRuntime();
     try{await applyRuntime({configRevision:(await settings.get()).revision,modRevision:modRevision()});send(res,202,{saved:true,applied:false,settings:saved,runtime:{...runtime}});}
     catch{send(res,200,{saved:true,applied:false,settings:saved,runtime:{...runtime},error:'Settings saved but not applied. Drafts retained. Ordinary restart or retry after work finishes is required.'});}return;
    }
   }
   if(path==='/api/configuration'){
    if(req.method==='GET'){send(res,200,await settings.get());return;}
    if(req.method==='POST'){const v=await body(req);if(Object.keys(v).join(',')!=='revision')fail(400,'Configuration revision required');if(v.revision!==(await settings.get()).revision)fail(409,'Configuration changed. Reload before starting.');if(settings.busy())fail(409,'Configuration already in progress or cancelling. Wait for the current setup to close.');send(res,202,settings.start(v.revision));return;}
   }
   if(path==='/api/configuration/answer'&&req.method==='POST'){try{send(res,200,settings.answer(await body(req)));}catch(error){fail((error as {status?:number}).status??400,(error as Error).message);}return;}
   if(path==='/api/configuration/cancel'&&req.method==='POST'){const v=await body(req);if(Object.keys(v).length)fail(400,'No fields expected');send(res,200,settings.cancel());return;}
   if(path==='/api/configuration/vision'&&req.method==='POST'){try{send(res,200,await settings.vision(await body(req)));}catch(error){fail((error as {status?:number}).status??400,'Invalid or conflicting HTTP image capability setting. Reload settings before retrying.');}return;}
   if(authenticated&&(path==='/api/runtime'||/^\/api\/sessions\/web-[0-9a-f-]+(?:\/turn)?$/.test(path)))await refreshRuntime();
   if(path==='/api/runtime'){
    if(req.method==='GET'){send(res,200,{...runtime,pendingApply:runtime.state==='pending'||runtime.state==='failed',modelOverride:config.provider.model!==appliedConfig.provider.model,modRevision:modRevision(),effectiveProvider:config.provider.type??(config.provider.model?'codex':null),effectiveModel:config.provider.model??null,activeTurns:active.size});return;}
    if(req.method==='POST'){
     const v=await body(req);if(Object.keys(v).sort().join(',')!=='configRevision,modRevision,revision'||v.revision!==runtime.revision||v.modRevision!==modRevision()||v.configRevision!==(await settings.get()).revision)fail(409,'Saved configuration or runtime changed. Refresh before applying; no work was interrupted.');
     await applyRuntime(v as {configRevision:unknown;modRevision:unknown});
     send(res,202,{...runtime});return;
    }
   }
   if(path==='/api/admin'&&req.method==='GET'){send(res,200,{webui:true,port:Number(new URL(url).port),bind:network.bind,sessions:metadata.size,activeTurns:active.size,maxConcurrentTurns:MAX_ACTIVE,provider:config.provider.type??'codex',model:config.provider.model??null});return;}
   if(path==='/api/presentation'){
    if(req.method==='GET'){send(res,200,await appearance.get());return;}
    if(req.method==='POST'){try{send(res,200,await appearance.save(await body(req)));}catch(error){const status=(error as {status?:number}).status;if(status===400||status===409)fail(status,(error as Error).message);throw error;}return;}
   }
   if(path==='/api/security'){
    if(req.method==='GET'){send(res,200,await settings.security());return;}
    if(req.method==='POST'){try{const saved=await settings.saveSecurity(await body(req));if(saved.passwordRequired!==passwordRequired){auth.revokeSessions();passwordRequired=saved.passwordRequired;if(passwordRequired)res.setHeader('Set-Cookie',auth.issueSession());}send(res,200,saved);}catch(error){fail((error as {status?:number}).status??400,'Security settings changed or are invalid. Reload before retrying.');}return;}
   }
   if(path==='/api/permissions'){
    if(req.method==='GET'){send(res,200,await settings.permissions());return;}
    if(req.method==='POST'){try{send(res,200,await settings.savePermissions(await body(req)));}catch(error){fail((error as {status?:number}).status??400,'Invalid or conflicting native access settings. Reload before retrying.');}return;}
   }
   if((path==='/api/password'||path==='/api/password/reset')&&req.method==='POST'){
    if(!passwordRequired)fail(409,'Enable Require Login Password For WebUI before changing its password');
    if(!auth.allowAttempt(req))fail(429,'Too many attempts; try again later');
    const reset=path.endsWith('/reset'),v=await body(req);if(Object.keys(v).sort().join(',')!==(reset?'next':'current,next')||(!reset&&typeof v.current!=='string')||typeof v.next!=='string')fail(400,'Expected new password and, for Change, current password');
    try{await auth.changePassword(req,reset?'':v.current as string,v.next as string,reset);}catch{fail(400,'Password change failed. Check current password and use 12–256 characters without control characters.');}
    send(res,200,{ok:true,otherSessionsRevoked:true});return;
   }
   if(path==='/api/mods'){
    if(req.method==='GET'){send(res,200,{revision:modRevision(),restartRequired:true,supportedAugmentVersions:['1.0'],mods:mods.statuses()});return;}
    if(req.method==='POST'){const value=await body(req);if(Object.keys(value).sort().join(',')!=='enabled,id,revision'||typeof value.id!=='string'||typeof value.enabled!=='boolean'||typeof value.revision!=='string')fail(400,'Expected mod id, enabled state and revision');if(value.revision!==modRevision())fail(409,'Mod choices changed in another tab or terminal. Reload choices; nothing was saved.');try{const rows=await mods.setEnabled(value.id as string,value.enabled as boolean);send(res,200,{revision:modRevision(),restartRequired:true,supportedAugmentVersions:['1.0'],mods:rows});}catch(error){fail(400,'Unknown or invalid mod package');}return;}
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
   if(path==='/api/memory-map/activity'&&req.method==='GET'){send(res,200,{working:active.size>0});return;}
   if(path==='/api/memory-map'&&req.method==='GET'){
    try{send(res,200,await memoryMap(dataRoot));}
    catch(error){
     if(!(error instanceof Error)||!/^Access level [1-4]: path is outside explicit scope:/.test(error.message))throw error;
     // The inventory is never a reason to expand the agent's filesystem grants.
     send(res,403,{error:'Memory Map is outside the current filesystem scope.'});
    }
    return;
   }
   if(path==='/api/widgets'){
    if(req.method==='GET'){send(res,200,await preferences.get());return;}
    if(req.method==='POST'){const value=await body(req);try{validateSettings(value,new Set(mods.allWidgetIds()));}catch{fail(400,'Invalid widget settings');}try{send(res,200,await preferences.save(value));}catch(error){if((error as {status?:number}).status===409)fail(409,(error as Error).message);throw error;}return;}
   }
   if(path==='/api/self'&&req.method==='GET'){
    // Only this installation's configured identity: no peer discovery or access.
    const name=await loadPersonalName(dataRoot),configured=await mods.extension<{id:string}>('webIdentity',lifecycleTools),id=configured?.id??'Augment';send(res,200,{id,name,communication:!!configured,agents:[{id,name,self:true}]});return;
   }
   if(path==='/api/sessions'||path.startsWith('/api/sessions?')){
    if(req.method==='GET'){
     const q=new URL(path,'http://local').searchParams;if([...q.keys()].some(k=>!['search','archived'].includes(k))||[...q.keys()].some(k=>q.getAll(k).length!==1)||(q.get('search')??'').length>200||q.has('archived')&&!['true','false'].includes(q.get('archived')!))fail(400,'Invalid conversation search');
     const term=(q.get('search')??'').trim().toLocaleLowerCase(),items=[];
     for(const m of metadata.values()){if(q.has('archived')&&!!m.archived!==(q.get('archived')==='true'))continue;if(term&&!m.title.toLocaleLowerCase().includes(term)&&!(await loadHistory(m.id)).some(e=>['user','assistant'].includes(e.role)&&e.content.toLocaleLowerCase().includes(term)))continue;items.push(visibleMetadata(m));}
     const backgroundReviews=activeReviews(dataRoot).length;
     send(res,200,{sessions:items.sort((a,b)=>b.updated.localeCompare(a.updated)),work:{working:active.size>0||backgroundReviews>0,foregroundTurns:active.size,backgroundReviews}});return;
    }
    if(req.method==='POST'){
     const value=await body(req);
     if(Object.keys(value).some(k=>k!=='title')||typeof value.title!=='string'||!value.title.trim()||value.title.length>80)fail(400,'Title must contain 1–80 characters');
     const admission=sessionAdmission.catch(()=>{}).then(async()=>{
      if(closing||draining)fail(503,'Service is draining current work');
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
   const match=/^\/api\/sessions\/([^/]+)(?:\/(turn|interrupt|private-entry|rename|draft|metadata|uploads|media)(?:\/([0-9a-f-]+)(\?download=1)?)?)?$/.exec(path);
   if(!match||!ID.test(match[1])||!metadata.has(match[1]))fail(404,'Not found');
   const m=metadata.get(match![1])!;
   if(match[3]&&match[2]!=='media')fail(404,'Not found');
   if(m.deleting)fail(409,'Conversation deletion is pending; restart to finish cleanup');
   if(req.method!=='GET'){
    const previous=mutating.get(m.id)??Promise.resolve();let release!:()=>void;
    const next=new Promise<void>(resolve=>release=resolve);mutating.set(m.id,next);
    releaseMutation=()=>{release();if(mutating.get(m.id)===next)mutating.delete(m.id);};
    await previous;
    if(!metadata.has(m.id))fail(404,'Not found');
    if(m.deleting)fail(409,'Conversation deletion is pending; restart to finish cleanup');
    if(closing||draining&&!isInterrupt(req))fail(503,'Service is draining current work');
   }
   if(match[2]==='media'&&match[3]&&req.method==='GET'){const item=await media.get(m.id,match[3]);res.writeHead(200,{...headers,'Content-Type':item.mime,'Content-Length':item.bytes.length,'Content-Disposition':`${match[4]||!item.mime.startsWith('image/')?'attachment':'inline'}; filename="${item.name.replace(/[^a-zA-Z0-9._ -]/g,'_')}"`});res.end(item.bytes);return;}
   if(match[2]==='uploads'&&req.method==='POST'&&!match[3]){
    if(req.headers.origin!==`http://${req.headers.host}`)fail(403,'Same-origin upload required');
    let size=0;const chunks:Buffer[]=[];for await(const chunk of req){size+=chunk.length;if(size>MAX_IMAGE+16384)fail(413,'Upload too large');chunks.push(chunk);}const bytes=Buffer.concat(chunks),type=req.headers['content-type']??'';
    let data:Buffer,mime:string,name:string;
    if(type.startsWith('multipart/form-data;')){let form:FormData;try{form=await new Response(bytes,{headers:{'Content-Type':type}}).formData();}catch{fail(400,'Malformed multipart upload');}const values=[...form!.entries()];if(values.length!==1||values[0][0]!=='image'||typeof values[0][1]==='string')fail(400,'Exactly one image file required');const file=values[0][1] as File;data=Buffer.from(await file.arrayBuffer());mime=file.type;name=file.name;}else{data=bytes;mime=type;name='Image';}
    send(res,201,await media.put(m.id,data,mime,name));return;
   }
   if(match[2]==='media'&&match[3]&&req.method==='DELETE'){await body(req);const history=await loadHistory(m.id);if(history.some(e=>e.images?.some(i=>i.id===match[3]))||history.some(e=>e.files?.some(f=>f.id===match[3]))||m.draftImages?.includes(match[3]))fail(409,'Media is still referenced');await media.get(m.id,match[3]);await media.remove(m.id,match[3]);send(res,200,{ok:true});return;}
   if(!match[2]&&req.method==='DELETE'){const value=await body(req);if(Object.keys(value).sort().join(',')!=='confirm,draftRevision,revision'||value.confirm!==m.id||value.revision!==(m.revision??0)||value.draftRevision!==(m.draftRevision??0))fail(409,'Confirm exact conversation and current revisions');if(active.has(m.id))fail(409,'Stop and wait for current work before deleting');if(m.recorded&&!sessions.adapter)fail(409,'Reenable Remember and Apply before deleting a recorded conversation, so its native memory is disposed too. Nothing was deleted.');if(sessions.adapter&&!sessions.adapter.remove)fail(409,'Native conversation store does not support deletion; no data was removed');m.deleting=true;await persist(m);await dispose(m);send(res,200,{deleted:m.id});return;}
   if(!match![2]&&req.method==='GET'){send(res,200,await details(m));return;}
   if(match[2]==='private-entry'&&req.method==='GET'){send(res,200,{prompt:active.get(m.id)?.privateEntry.view()??null});return;}
   if(match![2]==='draft'&&req.method==='GET'){send(res,200,{revision:m.draftRevision??0,text:m.draft??'',images:await media.infos(m.id,m.draftImages??[])});return;}
   if(req.method==='POST'&&match![2]){
    const value=await body(req);
    if(match[2]==='private-entry'){
     const status=active.get(m.id)?.privateEntry.answer(value)??409;
     if(status!==200)fail(status,'Private prompt changed or input is invalid. Nothing was accepted.');
     send(res,200,{accepted:true});return;
    }
    if(match![2]==='draft'){
     if(Object.keys(value).some(k=>!['revision','text','images'].includes(k))||!Number.isSafeInteger(value.revision)||typeof value.text!=='string'||value.text.length>16000)fail(400,'Invalid draft');
     const images=await media.infos(m.id,value.images??[]);
     if(value.revision!==(m.draftRevision??0))fail(409,'Draft changed in another tab. Your unsaved text is retained.');
     const previous=m.draft,previousImages=m.draftImages,version=m.draftRevision??0;m.draft=value.text as string;m.draftImages=images.map(i=>i.id);m.draftRevision=version+1;
     try{await persist(m);}catch(error){if(m.draftRevision===version+1){m.draft=previous;m.draftImages=previousImages;m.draftRevision=version;}throw error;}
     for(const id of previousImages??[])if(!m.draftImages.includes(id)&&!(await loadHistory(m.id)).some(e=>e.images?.some(i=>i.id===id)))await media.remove(m.id,id);
     send(res,200,{revision:m.draftRevision,text:m.draft,images});return;
    }
    if(match![2]==='metadata'){
     if(Object.keys(value).some(k=>!['revision','title','archived','pinned'].includes(k))||!Number.isSafeInteger(value.revision)||value.title!==undefined&&(typeof value.title!=='string'||!value.title.trim()||value.title.length>80||/[\u0000-\u001f\u007f]/.test(value.title))||value.archived!==undefined&&typeof value.archived!=='boolean'||value.pinned!==undefined&&typeof value.pinned!=='boolean')fail(400,'Invalid conversation settings');
     if(value.revision!==(m.revision??0))fail(409,'Conversation changed in another tab. Reload before saving.');
     const before={title:m.title,archived:m.archived,pinned:m.pinned,renamed:m.renamed,revision:m.revision};
     if(typeof value.title==='string'){m.title=value.title.trim();m.renamed=true;}if(typeof value.archived==='boolean')m.archived=value.archived;
     if(typeof value.pinned==='boolean')m.pinned=value.pinned;
     if(m.archived)m.pinned=false;
     m.revision=(m.revision??0)+1;
     try{await persist(m);}catch(error){if(m.revision===(before.revision??0)+1)Object.assign(m,before);throw error;}
     send(res,200,visibleMetadata(m));return;
    }
    if(match![2]==='rename'){
     if(Object.keys(value).some(k=>k!=='title')||typeof value.title!=='string'||!value.title.trim()||value.title.length>80||/[\u0000-\u001f\u007f]/.test(value.title))fail(400,'Title must contain 1–80 characters without control characters');
     const before=m.title,wasRenamed=m.renamed,title=(value.title as string).trim();m.title=title;m.renamed=true;
     try{await persist(m);}catch(error){if(m.title===title){m.title=before;m.renamed=wasRenamed;}throw error;}
     send(res,200,{id:m.id,title:m.title});return;
    }
    if(match![2]==='interrupt'){
     if(Object.keys(value).length)fail(400,'No fields expected');
     const live=active.get(m.id);if(live){live.stopped=true;live.controller.abort();}send(res,202,{interrupted:active.has(m.id),note:'Stops between model/tool calls; completed actions are not undone.'});return;
    }
    if(match[2]!=='turn')fail(404,'Not found');
    if(Object.keys(value).some(k=>!['message','draftRevision','images'].includes(k))||typeof value.message!=='string'||value.message.length>16000)fail(400,'Message must contain at most 16000 characters');
    const images=await media.infos(m.id,value.images??[]);if(!value.message.trim()&&!images.length)fail(400,'Message or image required');
    if(images.length&&!sessions.adapter?.supportsImages)fail(422,'Durable image messages require an enabled native image-capable conversation store (Remember). Your draft was not sent.');
    if(value.draftRevision!==undefined&&value.draftRevision!==(m.draftRevision??0))fail(409,'Draft changed in another tab; review before sending');
    await refreshRuntime();if(runtime.state!=='ready')fail(503,'Saved settings are not applied. Open Admin and use Save changes before sending work.');
    if(!active.has(m.id)&&active.size>=MAX_ACTIVE)fail(409,'Turn capacity reached');
    if(images.length||(await loadHistory(m.id)).some(e=>e.images?.length)){const probe=options.providerFactory?.()??createProvider(config.provider,{harness:'',compactionHarness:''});try{const capability=await probe.imageCapability?.();if(!capability?.supported)fail(422,capability?.reason??'Configured provider does not advertise image input');}finally{await probe.close?.();}}
    if(closing||draining)fail(503,'Service is draining current work');
    // Capability discovery may await another transport; recheck global capacity.
    await refreshRuntime();if(runtime.state!=='ready')fail(503,'Saved settings are not applied. Open Admin and use Save changes before sending work.');
    if(!active.has(m.id)&&active.size>=MAX_ACTIVE)fail(409,'Turn capacity reached');
    const current=active.get(m.id);
    if(current){
     if(current.stopped)fail(409,'Stop is settling. Your draft is retained; send again when ready.');
     if((m.steering?.length??0)>=32)fail(409,'Too many pending additions. Wait for the current action to settle.');
     const before={steering:m.steering,draft:m.draft,draftImages:m.draftImages,draftRevision:m.draftRevision};
     m.steering=[...(m.steering??[]),{entry:{role:'user',content:value.message as string,...(images.length?{images:images.map(i=>({id:i.id,chat:m.id}))}:{})},at:new Date().toISOString()}];
     if(value.draftRevision!==undefined){m.draft='';m.draftImages=[];m.draftRevision=(m.draftRevision??0)+1;}
     try{await persist(m);}catch(error){Object.assign(m,before);throw error;}
     current.controller.abort();send(res,202,{id:m.id,busy:true,steering:true});return;
    }
    if(m.steering?.length)fail(409,'Admitted updates need recovery. Restart before sending another turn; your draft is retained.');
    let turnLease:string;try{turnLease=gate!.enterOwner('web-turn:'+m.id);}catch{fail(409,'Inbound work is active or uncertain. Wait for it to finish or reconcile before sending; no turn was accepted.');}
    const controller=new AbortController();
    const live:Live={privateEntry:privateEntry(controller.signal),controller,promise:Promise.resolve(),completedBefore:m.completed??0,messageTimes:m.messageTimes??[],events:[],lease:turnLease};active.set(m.id,live);m.busy=true;m.error=null;m.ownerRequired=false;m.stateRevision=(m.stateRevision??0)+1;
    let admitted!:()=>void,rejected!:(error:unknown)=>void;
    const admission=new Promise<void>((resolve,reject)=>{admitted=resolve;rejected=reject;});
    live.promise=(async()=>{
     try{
      await persist(m);
      const history=await loadHistory(m.id);
      if(!history.length&&!m.renamed&&m.title==='New conversation')m.title=(value.message as string).trim().replace(/\s+/g,' ').slice(0,80)||'Image conversation';
      const entry:Entry={role:'user',content:value.message as string,...(images.length?{images:images.map(i=>({id:i.id,chat:m.id}))}:{})};
      const time=messageTime(history.length,entry,new Date().toISOString());
      history.push(entry);await sessions.save(m.id,history);if(sessions.adapter)m.recorded=true;
      m.messageTimes=[...(m.messageTimes??[]),time];if(value.draftRevision!==undefined&&value.draftRevision===(m.draftRevision??0)){m.draft='';m.draftImages=[];m.draftRevision=(m.draftRevision??0)+1;}await persist(m);live.messageTimes=m.messageTimes;
      admitted();await run(m,value.message as string,live);
     }catch(error){m.busy=false;m.error='Unable to save turn; no automatic replay.';active.delete(m.id);if(live.lease)gate?.leaveOwner(live.lease);await persist(m).catch(()=>{});rejected(error);}
    })();
    await admission;
    send(res,202,{id:m.id,busy:true});return;
   }
   fail(404,'Not found');
  })().catch(error=>{send(res,error instanceof HttpError||error instanceof MediaError?error.status:500,{error:error instanceof HttpError||error instanceof MediaError?error.message:'Local request failed'});req.resume();}).finally(()=>releaseMutation?.());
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
   if(m.busy){activityStore.save(m.id,activityStore.get(m.id).map(row=>row.status==='requested'?{...row,status:'failed',output:'Completion unconfirmed after process stop. Inspect state before retrying.'}:row));m.busy=false;m.stateRevision=(m.stateRevision??0)+1;m.error='Previous process stopped during a turn. Effects may be incomplete; inspect history before retrying.';await persist(m);}
   metadata.set(m.id,m);
  }
  gate=new SessionGate(dataRoot);
  // The exclusive WebUI writer lock proves these exact WebUI leases cannot be
  // live elsewhere. Never recover another CLI owner or the inbound worker.
  gate.leaveOwner('web-runtime');for(const id of metadata.keys())gate.leaveOwner('web-turn:'+id);
  lease=gate.enterOwner('web-runtime');
  // No executable package state before bind, exclusive writer, recovery and
  // cooperative ownership all succeed. Hook failure uses the same cleanup.
  lifecycleTools=new Tools({skills:new Skills(join(dataRoot,'skills'),join(dataRoot,'skills','.revisions')),cwd:join(dataRoot,'workspace'),settings:config.tools,search:config.search,webRead:config.web_read,firstRun:config.onboarding?.first_run,mods});
  appliedTools=observedTools=await toolConfiguration(lifecycleTools);
  await lifecycleTools.lifecycle('launch');
  runtimeTrace=new DiagnosticTrace(await lifecycleTools.diagnostics());
  await refreshRuntime();reportRuntime('startup');
  sessions.adapter=await lifecycleTools.sessionPersistence();
  for(const m of metadata.values())if(m.deleting)await dispose(m);else {if(m.steering?.length){if(m.recorded&&!sessions.adapter)throw Error('Reenable the native conversation store to recover admitted steering. No automatic replay.');await flushSteering(m);}const history=await loadHistory(m.id);if(sessions.adapter&&history.length&&!m.recorded){m.recorded=true;await persist(m);}if(!m.recorded||sessions.adapter)await media.prune(m.id,new Set([...(m.draftImages??[]),...history.flatMap(e=>e.images?.map(i=>i.id)??[])]));}
 }catch(error){
  closing=true;
  const stopped=new Promise<void>(resolve=>server.close(()=>resolve()));
  server.closeAllConnections();await Promise.allSettled([...requests]);await stopped;
  // No work/provider can exist before ready. Never remove another owner's lease
  // or the inbound worker that may have caused enterOwner() to reject startup.
  await settings.close();activityStore.close();auth.close();if(lease)gate?.leaveOwner(lease);gate?.close();lock?.close();throw error;
 }
 let closePromise:Promise<void>|undefined;
 if(lease){gate?.leaveOwner(lease);lease=undefined;}
 ready=true;
 const startReviews=()=>scheduleReviews({tools:lifecycleTools,session:'',history:[],factory:()=>{
  if(options.providerFactory)return options.providerFactory();
  let provider:Provider|undefined;
  return {async next(input){
   const [harness,compactionHarness,dreamHarness]=await Promise.all(['harness.md','compaction.md','skill-review-harness.md'].map(name=>loadHarness(join(root,'app/prompts',name))));
   if(input.signal?.aborted)throw Error('Review cancelled.');
   provider=createProvider(config.provider,{harness,compactionHarness,dreamHarness});return provider.next(input);
  },async close(){await provider?.close?.();}};
 },notice:r=>saveSkillActivity(r.session,r),failure:saveReviewFailure});startReviews();
 let communicationSync=await mods.extension<{close():Promise<void>}>("webSync",lifecycleTools);
 const web:WebUI={url,passwordFile:auth.passwordFile,async drain(){draining=true;await Promise.allSettled([...active.values()].map(l=>l.promise));await web.close();},close(){return closePromise??=(async()=>{
  closing=true;for(const live of active.values())live.controller.abort();await settings.close();await Promise.allSettled([...active.values()].map(l=>l.provider?.close?.()));await reload;await communicationSync?.close();const stopped=new Promise<void>(resolve=>server.close(()=>resolve()));
  // Browsers may preconnect without sending any HTTP headers. Idle HTTP cleanup
  // alone leaves those sockets alive until the header timeout (and delays exit).
  server.closeAllConnections();await Promise.allSettled([...requests]);
  for(const live of active.values())live.controller.abort();
  await Promise.allSettled([...active.values()].map(l=>l.provider?.close?.()));
  await Promise.allSettled([...active.values()].map(l=>l.promise));await stopped;
  await closeReviews(dataRoot);
  await (await import('../managed-process.ts')).closeManagedProcesses(dataRoot);activityStore.close();auth.close();if(lease)gate?.leaveOwner(lease);gate?.close();lock?.exec('ROLLBACK');lock?.close();
 })();}};
 return web;
}
