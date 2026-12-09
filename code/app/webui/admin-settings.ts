import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '../dependencies/toml.ts';
import {parseConfig} from '../config.ts';
import {configText} from '../config-text.ts';
import {commitConfiguration} from '../config-transaction.ts';
import {withAccessLock,AccessPolicy,accessBlock,parseAccess} from '../access.ts';
import {terminalAccent,DEFAULT_TERMINAL_ACCENT} from '../terminal-theme.ts';
import {validateEffects,defaultEffects} from './effect-settings.ts';
import type {ModStatus} from '../mods.ts';
const hash=(text:string|null)=>createHash('sha256').update(text??'<absent>').digest('hex');
const invalid=(message:string,status=400)=>Object.assign(Error(message),{status});
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
/** One compare-before-write native transaction for every ordinary Admin draft.
 * Password rotation remains a separate authenticated security operation. */
export function adminSettings(data:string,statuses:()=>ModStatus[],providerDraft:()=>{id:string;changes:Parameters<typeof commitConfiguration>[0];service:boolean}|undefined=()=>undefined){
 const paths={config:join(data,'config/augment.toml'),security:join(data,'config/webui.toml'),mods:join(data,'config/mods.toml'),effects:join(data,'memory/webui/effects.json')};
 async function sources(){const entries=await Promise.all(Object.entries(paths).map(async([key,path])=>{let text:string|null;try{text=await readFile(path,'utf8');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;text=null;}return [key,text] as const;}));return Object.fromEntries(entries);}
 async function get(includeDraft=true){const selectedDraft=includeDraft?providerDraft():undefined;const s=await sources(),config=parseConfig(parse(selectedDraft?.changes.find(c=>c.path===paths.config)?.content??s.config!)),network=parse(s.security??''),mods=statuses();let effects=s.effects===null?defaultEffects():JSON.parse(s.effects);if([undefined,null,''].includes(effects.preset))effects.preset='mixed';validateEffects(effects);if(effects.preset==='orange')effects={...effects,preset:'clean'};
  return {revisions:{...Object.fromEntries(Object.entries(s).map(([k,v])=>[k,hash(v)])),providerDraft:selectedDraft?.id??null},values:{agentName:config.agent_name??'',accent:config.terminal?.accent??DEFAULT_TERMINAL_ACCENT,vision:config.provider.vision===true,access:config.access!,passwordRequired:network.require_password!==false,mods:Object.fromEntries(mods.filter(m=>!m.error).map(m=>[m.id,m.desired])),effects,service:selectedDraft?.service??false},provider:config.provider.type??null,mods,serviceAvailable:selectedDraft?.service??false};
 }
 let queue:Promise<unknown>=Promise.resolve();
 function save(input:Record<string,unknown>){const snapshot=structuredClone(input);const next=queue.catch(()=>{}).then(()=>withAccessLock(data,false,async()=>{
  if(Object.keys(snapshot).sort().join(',')!=='revisions,values'||!object(snapshot.revisions)||!object(snapshot.values))throw invalid('Expected all settings drafts and their original revisions');
  const v=snapshot.values,r=snapshot.revisions;
  if(Object.keys(v).sort().join(',')!=='accent,access,agentName,effects,mods,passwordRequired,service,vision'||Object.keys(r).sort().join(',')!=='config,effects,mods,providerDraft,security')throw invalid('Incomplete settings snapshot');
  if(typeof v.service!=='boolean')throw invalid('Invalid service setup choice');
  if(v.service)throw invalid('Service setup starts Augment immediately. This WebUI has no safe service handoff. Deselect service setup to save ordinary settings, or stop this instance and use native terminal setup. All drafts are retained; nothing was saved.',409);
  const s=await sources();if(Object.entries(s).some(([key,text])=>r[key]!==hash(text)))throw invalid('Settings changed in another tab or terminal. Your drafts are retained; reload saved values before retrying.',409);
  const staged=providerDraft();if(r.providerDraft!==(staged?.id??null))throw invalid('Provider draft changed. Your edits are retained.',409);
  const providerChange=staged?.changes.find(c=>c.path===paths.config);if(providerChange&&providerChange.before!==s.config)throw invalid('Saved configuration changed since provider setup. Draft retained.',409);
  const doc=parse(providerChange?.content??s.config!),config=parseConfig(doc);
  if(typeof v.agentName!=='string'||v.agentName.length>4096||/[\x00-\x1f\x7f]/.test(v.agentName)||typeof v.vision!=='boolean'||typeof v.passwordRequired!=='boolean')throw invalid('Invalid name, capability or login setting');
  const accent=terminalAccent(v.accent),access=parseAccess(v.access);validateEffects(v.effects);
  if(config.provider.type!=='openai-compatible'&&v.vision!==!!config.provider.vision)throw invalid('Codex image capability comes from the provider catalog');
  const mods=statuses().filter(m=>!m.error);if(!object(v.mods)||Object.keys(v.mods).length!==mods.length||mods.some(m=>typeof v.mods[m.id]!=='boolean')||Object.keys(v.mods).some(id=>!mods.some(m=>m.id===id)))throw invalid('Unknown or invalid mod choice');
  doc.agent_name=v.agentName;doc.terminal={...(doc.terminal as object??{}),accent};doc.access=access;if(config.provider.type==='openai-compatible')doc.provider={...(doc.provider as object),vision:v.vision};parseConfig(doc);
  const network=parse(s.security??'');network.require_password=v.passwordRequired;
  const choices=parse(s.mods??'');choices.mods={...(choices.mods as object??{}),...v.mods};
  const currentEffects=s.effects===null?defaultEffects():JSON.parse(s.effects);if(v.effects.revision!==currentEffects.revision)throw invalid('Text effects changed; drafts retained',409);
  const normalized={...v.effects,preset:v.effects.preset==='orange'?'clean':v.effects.preset};const effectsChanged=JSON.stringify({...normalized,revision:0})!==JSON.stringify({...currentEffects,revision:0});
  const contents={config:configText(s.config!,doc),security:configText(s.security??'',network,{refreshGuidance:false}),mods:configText(s.mods??'',choices,{refreshGuidance:false}),effects:effectsChanged?JSON.stringify({...normalized,revision:currentEffects.revision+1}):s.effects};
  const changes=Object.entries(contents).filter(([key,content])=>content!==s[key]&&content!==null).map(([key,content])=>({path:paths[key as keyof typeof paths],before:s[key],content:content!}));
  if(JSON.stringify(config.access)!==JSON.stringify(access)){const path=join(data,'identity/augment.md'),before=await readFile(path,'utf8');changes.push({path,before,content:accessBlock(before,new AccessPolicy(data,access))});}
  changes.push(...(staged?.changes.filter(c=>c.path!==paths.config)??[]));
  await commitConfiguration(changes,join(data,'config'));return {...await get(false),savedDraftId:staged?.id??null};
 }));queue=next;return next;}
 return {get,save};
}
