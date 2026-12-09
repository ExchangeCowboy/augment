import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {runConfig,configureCodex,configureService,type ConfigIO} from '../config-command.ts';
import {ConfigCancelled} from '../config-terminal.ts';
import {loadConfig,parseConfig} from '../config.ts';
import {parse} from '../dependencies/toml.ts';
import {configText} from '../config-text.ts';
import {commitConfiguration} from '../config-transaction.ts';
import {loadWebUIConfig} from './config.ts';
import {saveAccessSettings} from '../access.ts';
const revision=(text:string)=>createHash('sha256').update(text).digest('hex');
const invalid=(message:string,status=400)=>Object.assign(Error(message),{status});
type Prompt={kind:'choice'|'text'|'private';title:string;choices?:{id:string;label:string}[]};
type State={id:string;revision:number;state:'running'|'waiting-owner'|'completed'|'cancelled'|'failed';prompt:Prompt|null;notice:string;device?:{url:string;code:string}};
type Runner=(root:string,data:string,io:ConfigIO,options:Parameters<typeof runConfig>[3])=>Promise<void>;
/** A private owner form adapter for the *same* CLI configuration transaction.
 * Never retain answers, raw process output, keys or previous prompts in evidence. */
export function configuration(root:string,data:string,options:{draft?:boolean;runner?:Runner;codex?:()=>Promise<void>;models?:NonNullable<Parameters<typeof runConfig>[3]>['models'];verifyCodex?:()=>Promise<void>;service?:()=>Promise<void>}={}){
 let settling=false,state:State|undefined,pending:{resolve:(s:string)=>void;reject:(e:Error)=>void}|undefined,abort:AbortController|undefined,timer:ReturnType<typeof setTimeout>|undefined,finished:Promise<void>=Promise.resolve();
 let draft:{id:string;changes:Parameters<typeof commitConfiguration>[0];service:boolean}|undefined;
 const snapshot=()=>state?structuredClone(state):null;
 const change=(fields:Partial<State>)=>{if(state){Object.assign(state,fields);state.revision++;}};
 const check=()=>{if(abort?.signal.aborted)throw new ConfigCancelled();};
 const ask=(prompt:Prompt)=>{check();change({state:'waiting-owner',prompt,device:undefined,...(state?.notice==='Checking configuration…'?{notice:''}:{})});return new Promise<string>((resolve,reject)=>{pending={resolve,reject};});};
 const io:ConfigIO={check,print(text){check();change({notice:text.slice(0,1000)});},ports(){},async external(action){check();return action();},async select(){return await io.radio('Provider',[{id:'codex',label:'OpenAI Subscription'},{id:'openai-compatible',label:'Custom API (Local LLM)'}]) as 'codex'|'openai-compatible';},radio(title,choices){return ask({kind:'choice',title,choices});},ask(title,masked=false){return ask({kind:masked?'private':'text',title});}};
 async function execute(executable:string,args:string[],cwd:string){
  check();
  const job=state?.id;const update=(fields:Partial<State>)=>{if(state?.id===job&&!abort?.signal.aborted)change(fields);};
  const env={...process.env};delete env.OPENAI_API_KEY;delete env.CODEX_API_KEY;
  await new Promise<void>((resolve,reject)=>{
   const child=spawn(executable,args,{cwd,env,stdio:['ignore','pipe','pipe'],signal:abort!.signal});let buffer='',url='',code='';
   // Parse only the public device instructions; discard all other output. Never
   // expose raw Codex/npm stderr, which can contain local paths or credentials.
   const consume=(bytes:Buffer)=>{buffer=(buffer+bytes.toString().replace(/\x1b\[[0-9;]*m/g,'')).slice(-8192);const link=buffer.match(/https:\/\/auth\.openai\.com\/codex\/device\b/);const token=buffer.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/);if(link)url=link[0];if(token)code=token[0];if(url&&code)update({state:'waiting-owner',prompt:null,device:{url,code},notice:'Complete Codex sign-in in the provider page. Waiting for the provider; do not enter a password here.'});};
   child.stdout.on('data',consume);child.stderr.on('data',consume);
   child.once('error',()=>reject(Error('Provider setup could not start or was cancelled. Nothing was saved.')));
   child.once('close',status=>{buffer='';url='';code='';update({state:'running',device:undefined,notice:'Checking configuration…'});status===0?resolve():reject(Error('Provider setup failed or was cancelled. Nothing was saved.'));});
  });
 }
 async function get(){const source=await readFile(join(data,'config/augment.toml'),'utf8'),config=parseConfig(parse(draft?.changes.find(c=>c.path===join(data,'config/augment.toml'))?.content??source)),p=config.provider;return {revision:revision(source),provider:p.type??null,model:p.model??null,baseURL:p.base_url??null,keySource:p.api_key_file?'private file':p.api_key_env?'environment':'none',vision:p.vision===true,webui:config.webui!==false,flow:snapshot(),settling,draftId:draft?.id??null,serviceRequested:draft?.service??false};}
 function start(expected:unknown){if(settling||state&&['running','waiting-owner'].includes(state.state))throw invalid('Configuration already in progress or cancelling. Wait for it to close.',409);
  settling=true;abort=new AbortController();state={id:randomUUID(),revision:0,state:'running',prompt:null,notice:''};
  finished=(async()=>{const source=await readFile(join(data,'config/augment.toml'),'utf8');if(revision(source)!==expected)throw invalid('Configuration changed. Reload before starting; nothing was saved.',409);
   let changes:Parameters<typeof commitConfiguration>[0]=[],service=false;
   await (options.runner??runConfig)(root,data,io,{...options,codex:options.codex??(()=>configureCodex(root,data,io,{execute})),...(options.draft?{commit:async value=>{changes=structuredClone(value);},service:async()=>{service=true;}}:{service:options.service??(()=>configureService(root,data))})});check();
   if(options.draft&&changes.length)draft={id:randomUUID(),changes,service};
   change({state:'completed',prompt:null,notice:options.draft?'Provider draft ready. Save changes persists and applies it with your other edits.'+(service?' Service setup requires an ordinary terminal handoff; this WebUI cannot safely start it. Deselect service setup before saving, or stop this instance and use native terminal setup.':''):'Configuration saved. Apply saved configuration to update this browser runtime. Other terminal sessions keep their settings until relaunched.'});
  })().catch(error=>{change({state:abort?.signal.aborted||error instanceof ConfigCancelled?'cancelled':'failed',prompt:null,device:undefined,notice:abort?.signal.aborted?'Configuration cancelled. Already completed writes are not undone.':'Configuration failed or changed concurrently. Nothing pending was applied. Check connection/sign-in or retry setup.'});}).finally(()=>{pending=undefined;clearTimeout(timer);settling=false;});
  timer=setTimeout(()=>cancel(),600000);timer.unref();return snapshot();
 }
 function answer(value:Record<string,unknown>){if(Object.keys(value).sort().join(',')!=='answer,id,revision'||!state||value.id!==state.id||value.revision!==state.revision||!pending||!state.prompt)throw invalid('Configuration step changed. Refresh this step; nothing was submitted.',409);
  if(typeof value.answer!=='string'||value.answer.length>8192||/[\x00-\x1f\x7f]/.test(value.answer))throw invalid('Invalid configuration answer');
  if(state.prompt.choices&&!state.prompt.choices.some(c=>c.id===value.answer))throw invalid('Select a listed choice');
  const resolve=pending.resolve;pending=undefined;change({state:'running',prompt:null,notice:'Checking configuration…'});resolve(value.answer);return snapshot();
 }
 function cancel(){abort?.abort();pending?.reject(new ConfigCancelled());pending=undefined;change({state:'cancelled',prompt:null,device:undefined,notice:'Configuration cancelled. Completed writes are not undone.'});return snapshot();}
 async function vision(value:Record<string,unknown>){if(Object.keys(value).sort().join(',')!=='revision,vision'||typeof value.vision!=='boolean')throw invalid('Expected HTTP image capability and configuration revision');const file=join(data,'config/augment.toml'),before=await readFile(file,'utf8');if(revision(before)!==value.revision)throw invalid('Configuration changed. Reload settings; your edit is retained.',409);const doc=parse(before);const config=parseConfig(doc);if(config.provider.type!=='openai-compatible')throw invalid('Codex image capability comes from its actual model catalog, not a manual override.');(doc.provider as Record<string,unknown>).vision=value.vision;parseConfig(doc);await commitConfiguration([{path:file,before,content:configText(before,doc,{refreshGuidance:false})}],join(data,'app/temp'));return get();}
 async function security(){let text:string|null;try{text=await readFile(join(data,'config/webui.toml'),'utf8');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;text=null;}return {revision:revision(text??'<absent>'),passwordRequired:(await loadWebUIConfig(join(data,'config'))).passwordRequired};}
 let securityQueue:Promise<unknown>=Promise.resolve();
 function saveSecurity(value:Record<string,unknown>){const snapshot=structuredClone(value);const next=securityQueue.catch(()=>{}).then(()=>saveSecurityUnlocked(snapshot));securityQueue=next;return next;}
 async function saveSecurityUnlocked(value:Record<string,unknown>){
  if(Object.keys(value).sort().join(',')!=='passwordRequired,revision'||typeof value.passwordRequired!=='boolean')throw invalid('Expected password requirement and revision');
  const file=join(data,'config/webui.toml');let before:string|null;try{before=await readFile(file,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;before=null;}
  if(revision(before??'<absent>')!==value.revision)throw invalid('Security settings changed. Reload before saving.',409);
  const doc=parse(before??'');doc.require_password=value.passwordRequired;
  await commitConfiguration([{path:file,before,content:configText(before??'',doc,{refreshGuidance:false})}],join(data,'config'));return security();
 }
 async function permissions(){const source=await readFile(join(data,'config/augment.toml'),'utf8');return {revision:revision(source),access:parseConfig(parse(source)).access};}
 async function savePermissions(value:Record<string,unknown>){
  if(Object.keys(value).sort().join(',')!=='access,revision')throw invalid('Expected native access settings and revision');
  const before=await readFile(join(data,'config/augment.toml'),'utf8');if(revision(before)!==value.revision)throw invalid('Configuration changed. Reload before saving permissions.',409);
  await saveAccessSettings(data,value.access,before);return permissions();
 }
 return {draft:()=>draft,clearDraft:(expected:string|null)=>{if(draft?.id!==expected)return;if(draft&&state?.state==='completed')change({notice:'Provider configuration saved. Runtime application is reported separately.'});draft=undefined;},get,start,answer,cancel,vision,security,saveSecurity,permissions,savePermissions,snapshot,busy:()=>settling,async close(){cancel();await finished;}};
}
