import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, isAbsolute, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parse, stringify } from "smol-toml";
import type { Tools } from "./tools.ts";
import {migrateModPackages,retireStockPaths} from './mod-data.ts';
import {configText} from './config-text.ts';
import { legacyToolNames } from "./tool-aliases.ts";
import type { Entry } from "./types.ts";
import { parseSkill } from "./skills.ts";

const DEFAULT_MODS=new Set(['clock','cortex','diagnostics','dream','edit-file','load-skill','vault','remember','skill-management','run-command','update-soul','update-user','web']);
const ID=/^[a-z][a-z0-9-]{0,62}$/;
const WIDGET_ID=/^[a-z][a-z0-9-]{0,62}$/;
const MAX_PACKAGES=128,MAX_MANIFEST=64_000,MAX_WIDGETS=32;
type Manifest={Id:string;FriendlyName:string;FriendlyDescription:string;AugmentVersion:"1.0";Version?:string;Skills:boolean;Tools:boolean;Widgets:boolean;Availability?:{File:string;Path:string[];Equals:boolean}};
type Package={id:string;folder:string;manifest?:Manifest;error?:string;widgets:ModWidget[];running:boolean};
type LifecycleModule={automaticSkills?:(tools:Tools)=>string[];extensions?:Record<string,(...args:any[])=>any>;sessionPersistence?:(tools:Tools)=>Promise<import("./session-persistence.ts").SessionPersistence|undefined>;onBeforeTurn?:(tools:Tools,query:string,context:readonly Entry[])=>Entry|undefined|Promise<Entry|undefined>;onLaunch?:(tools:Tools)=>void|Promise<void>;onNewSession?:(tools:Tools)=>void|Promise<void>};
export type ModWidget={id:string;packageId:string;title:string;text:string};
export type ModStatus={id:string;friendlyName:string;friendlyDescription:string;augmentVersion:string|null;version:string|null;components:{skills:boolean;tools:boolean;widgets:boolean};desired:boolean;running:boolean;pendingRestart:boolean;error:string|null};
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==="object"&&!Array.isArray(value);}
function boundedError(error:unknown):string{return (error instanceof Error?error.message:String(error)).replace(/[\r\n]+/g," ").slice(0,300);}
function contained(root:string,path:string):void{const rel=relative(realpathSync(root),realpathSync(path));if(rel===".."||rel.startsWith(`..${sep}`)||isAbsolute(rel))throw Error("Mod path escapes its package.");}
function regular(path:string,label:string,max?:number):void{const stat=lstatSync(path);if(stat.isSymbolicLink()||!stat.isFile()||(max!==undefined&&stat.size>max))throw Error(`Invalid ${label}.`);}
function directory(path:string,label:string):void{const stat=lstatSync(path);if(stat.isSymbolicLink()||!stat.isDirectory())throw Error(`Invalid ${label}.`);}
function supportedVersion(value:unknown):"1.0"{
 if(typeof value!=="string")throw Error('AugmentVersion is required and must be the exact string "1.0".');
 switch(value){case "1.0":return value;default:throw Error(`Unsupported AugmentVersion ${JSON.stringify(value)}; this Augment supports only "1.0".`);}
}
function parseManifest(folder:string,name:string):Manifest{
 const file=join(folder,"mod.toml");regular(file,`${name} mod.toml`,MAX_MANIFEST);contained(folder,file);
 const value:unknown=parse(readFileSync(file,"utf8"));if(!object(value))throw Error("mod.toml must be a table.");
 const allowed=["Id","FriendlyName","FriendlyDescription","AugmentVersion","Version","Skills","Tools","Widgets","Availability"];
 if(Object.keys(value).some(key=>!allowed.includes(key)))throw Error(`Unknown mod.toml field in ${name}.`);
 if(value.Id!==name||typeof value.Id!=="string"||!ID.test(value.Id))throw Error("Mod Id must match its lowercase package directory.");
 if(typeof value.FriendlyName!=="string"||!value.FriendlyName.trim()||value.FriendlyName.length>100)throw Error("FriendlyName must contain 1–100 characters.");
 if(typeof value.FriendlyDescription!=="string"||!value.FriendlyDescription.trim()||value.FriendlyDescription.length>500)throw Error("FriendlyDescription must contain 1–500 characters.");
 if(value.Availability!==undefined){const a=value.Availability;if(!object(a)||Object.keys(a).sort().join(",")!=="Equals,File,Path"||typeof a.File!=="string"||!/^config\/[a-z][a-z0-9-]*\.toml$/.test(a.File)||!Array.isArray(a.Path)||!a.Path.length||!a.Path.every(k=>typeof k==="string"&&/^[a-z][a-z0-9_]*$/.test(k))||typeof a.Equals!=="boolean")throw Error("Invalid mod Availability condition.");}
 const augmentVersion=supportedVersion(value.AugmentVersion);
 if(value.Version!==undefined&&(typeof value.Version!=="string"||!value.Version.trim()||value.Version.length>64))throw Error("Version must be a short nonempty string when present.");
 for(const key of ["Skills","Tools","Widgets"]){if(value[key]===undefined)value[key]=false;else if(typeof value[key]!=="boolean")throw Error(`${key} must be true or false when present.`);}
 return {...value,AugmentVersion:augmentVersion} as Manifest;
}
function widgets(folder:string,manifest:Manifest):ModWidget[]{
 if(!manifest.Widgets)return [];
 const root=join(folder,"widgets");directory(root,"widgets directory");contained(folder,root);
 const entries=readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name));if(entries.length>MAX_WIDGETS)throw Error(`Mod ${manifest.Id} has too many widgets.`);
 const found:ModWidget[]=[],ids=new Set<string>();
 for(const entry of entries){
  if(entry.isSymbolicLink()||!entry.isFile()||!entry.name.endsWith(".toml"))throw Error(`Invalid widget entry in ${manifest.Id}.`);
  const file=join(root,entry.name);regular(file,"widget manifest",32_000);contained(root,file);const value:unknown=parse(readFileSync(file,"utf8"));
  if(!object(value)||Object.keys(value).sort().join(",")!=="FriendlyName,Id,Text"||typeof value.Id!=="string"||!WIDGET_ID.test(value.Id)||entry.name!==`${value.Id}.toml`||typeof value.FriendlyName!=="string"||!value.FriendlyName.trim()||value.FriendlyName.length>100||typeof value.Text!=="string"||!value.Text.trim()||value.Text.length>8_000)throw Error(`Invalid text widget manifest in ${manifest.Id}.`);
  if(ids.has(value.Id))throw Error(`Duplicate widget ${value.Id} in ${manifest.Id}.`);ids.add(value.Id);found.push({id:`mod:${manifest.Id}:${value.Id}`,packageId:manifest.Id,title:value.FriendlyName,text:value.Text});
 }
 return found;
}
function validateTools(folder:string,manifest:Manifest):void{
 if(!manifest.Tools)return;const root=join(folder,"tools"),entries=readdirSync(root,{withFileTypes:true});if(entries.length>128)throw Error(`Mod ${manifest.Id} has too many tools.`);
 for(const entry of entries){if((manifest.Id==="cortex"&&["cortex","cortex-search","cortex-read","cortex-create","cortex-update"].includes(entry.name)||manifest.Id==="password-vault-lite"&&["vault-add","vault-find","vault-delete","vault-ssh-exec","vault-ssh-reset"].includes(entry.name)||manifest.Id==="password-vault"&&entry.name==="password-vault")&&entry.isDirectory()&&!existsSync(join(root,entry.name,"tool.json")))continue;if(entry.isSymbolicLink()||!entry.isDirectory()||!/^[a-z][a-z0-9_-]{0,62}$/.test(entry.name))throw Error(`Invalid tool directory in ${manifest.Id}.`);const tool=join(root,entry.name),metadata=join(tool,"tool.json");directory(tool,"tool directory");contained(root,tool);regular(metadata,"tool metadata",128_000);contained(tool,metadata);const value:unknown=JSON.parse(readFileSync(metadata,"utf8"));if(!object(value)||value.name!==entry.name||typeof value.description!=="string"||!value.description.trim()||!object(value.parameters)||value.parameters.type!=="object"||typeof value.entry!=="string"||!/^[a-z][a-z0-9_-]*\.ts$/.test(value.entry)||!object(value.defaults)||typeof value.defaults.enabled!=="boolean")throw Error(`Invalid tool metadata in ${manifest.Id}.`);const executable=join(tool,value.entry);regular(executable,"tool entry",256_000);contained(tool,executable);}
}
function validateSkills(folder:string,manifest:Manifest):void{
 if(!manifest.Skills)return;const root=join(folder,"skills"),entries=readdirSync(root,{withFileTypes:true});if(entries.length>128)throw Error(`Mod ${manifest.Id} has too many skills.`);
 for(const entry of entries){if((manifest.Id==="cortex"&&["cortex-use","cortex-search-use","cortex-read-use","cortex-create-use","cortex-update-use"].includes(entry.name)||manifest.Id==="password-vault-lite"&&entry.name==="vault-lite-use"||manifest.Id==="password-vault"&&entry.name==="password-vault-use")&&entry.isDirectory()&&!existsSync(join(root,entry.name,"SKILL.md")))continue;if(entry.isSymbolicLink()||!entry.isDirectory()||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.name))throw Error(`Invalid skill directory in ${manifest.Id}.`);const skillRoot=join(root,entry.name),file=join(skillRoot,"SKILL.md");directory(skillRoot,"skill directory");contained(root,skillRoot);regular(file,"skill document",32_000);contained(skillRoot,file);if(parseSkill(readFileSync(file,"utf8")).name!==entry.name)throw Error(`Skill folder and frontmatter disagree in ${manifest.Id}.`);}
}

/** Startup-snapshotted, inert-first local package registry. Mods are trusted host code, not a sandbox. */
export class ModRegistry{
 root:string;private packages:Package[]=[];private running=new Set<string>();private modules=new Map<string,Promise<LifecycleModule>>();private configFile:string;private launchOutcome?:Promise<void>;
 constructor(root:string,configDirectory:string,options:{readOnly?:boolean}={}){
  this.root=root;
  if(!options.readOnly)migrateModPackages(dirname(root));
  if(!options.readOnly&&existsSync(join(root,'vault/mod.toml'))&&['password-vault','password-vault-lite'].some(id=>existsSync(join(root,id,'mod.toml'))))retireStockPaths(dirname(root));
  if(!options.readOnly){mkdirSync(root,{recursive:true});mkdirSync(configDirectory,{recursive:true});}
  if(existsSync(root))directory(root,"Mods directory");if(existsSync(configDirectory))directory(configDirectory,"config directory");this.configFile=join(configDirectory,"mods.toml");
  if(options.readOnly&&!existsSync(root))return;
  const children=readdirSync(root,{withFileTypes:true}).filter(entry=>!entry.name.startsWith(".")&&!["AGENTS.md","AUTHORING.md"].includes(entry.name)).sort((a,b)=>a.name.localeCompare(b.name));if(children.length>MAX_PACKAGES)throw Error(`Mods contains more than ${MAX_PACKAGES} packages.`);
  for(const child of children){
   // An updated retired onboarding folder may contain only preserved inert owner guides.
   if(["onboarding","password-vault","password-vault-lite"].includes(child.name)&&child.isDirectory()&&!existsSync(join(root,child.name,"mod.toml")))continue;
   const item:Package={id:child.name,folder:join(root,child.name),widgets:[],running:false};this.packages.push(item);
   try{
    if(child.isSymbolicLink()||!child.isDirectory()||!ID.test(child.name))throw Error(`Invalid mod package directory: ${child.name}.`);directory(item.folder,`${child.name} package`);contained(root,item.folder);
    item.manifest=parseManifest(item.folder,child.name);
    for(const [flag,name]of [[item.manifest.Skills,"skills"],[item.manifest.Tools,"tools"]]as const)if(flag){const path=join(item.folder,name);directory(path,`${child.name} ${name} directory`);contained(item.folder,path);}
    validateSkills(item.folder,item.manifest);validateTools(item.folder,item.manifest);
    const hook=join(item.folder,"mod.ts");if(existsSync(hook)){regular(hook,`${child.name} lifecycle module`,128_000);contained(item.folder,hook);}
    item.widgets=widgets(item.folder,item.manifest);
   }catch(error){item.error=boundedError(error);}
  }
  const choices=this.readChoices();let changed=!existsSync(this.configFile);for(const item of this.packages)if(item.manifest&&!item.error&&choices[item.id]===undefined){choices[item.id]=this.defaultEnabled(item.id,configDirectory);changed=true;}
  if(changed&&!options.readOnly)this.writeChoices(choices);
  for(const item of this.packages)if(item.manifest&&!item.error&&choices[item.id]===true){item.running=true;this.running.add(item.id);}
 }
 private defaultEnabled(id:string,configDirectory=join(this.configFile,"..")):boolean {
  if(id==='vault'){
   const choices=this.readChoices();
   if(choices.vault!==undefined)return choices.vault;
   if(choices['password-vault']!==undefined||choices['password-vault-lite']!==undefined)return (choices['password-vault']===true)!==(choices['password-vault-lite']===true);
  }
  const migrated:Record<string,string>={"load-skill":"load-skill",a2a:"a2a","run-command":"run-command","edit-file":"edit-file","teach-agent":"teach-agent","update-soul":"update-soul","update-user":"update-user",onboarding:"onboarding-tool"};
  const earlier:Record<string,string>={clock:"clock",cortex:"cortex",dream:"dream",remember:"remember",web:"web_search"};
  const name=Object.hasOwn(migrated,id)?migrated[id]:Object.hasOwn(earlier,id)?earlier[id]:undefined;if(!name)return DEFAULT_MODS.has(id);
  let known=false,enabled=true;
  for(const candidate of new Set([name,legacyToolNames[name]].filter(Boolean))){
   const file=join(configDirectory,`${candidate}.toml`);
   if(existsSync(file)){regular(file,"legacy tool settings");const value=parse(readFileSync(file,"utf8"));known=true;if(value.enabled===false)enabled=false;}
  }
  const main=join(configDirectory,"augment.toml");
  if(existsSync(main)){regular(main,"main settings");const value=parse(readFileSync(main,"utf8"));if(object(value.tools))for(const candidate of [name,legacyToolNames[name]])if(typeof value.tools[candidate]==="boolean"){known=true;if(value.tools[candidate]===false)enabled=false;}}
  // The bootstrap reader defaults on only when there is no saved choice.
  // Legacy per-tool/main-config false still wins; other mods retain their defaults.
  return known?enabled:DEFAULT_MODS.has(id);
 }
 /** Running packages stay frozen; declarative component availability rereads durable owner state. */
 available(id:string):boolean{
  const item=this.packages.find(p=>p.id===id);if(!item?.running)return false;
  const condition=item.manifest?.Availability;if(!condition)return true;
  const file=join(this.configFile,"../..",condition.File);
  if(!existsSync(file))return false;regular(file,"mod availability settings");
  let value:unknown=parse(readFileSync(file,"utf8"));for(const key of condition.Path)value=object(value)?value[key]:undefined;
  return value===condition.Equals;
 }
 allowsComponent(kind:"tools"|"skills",name:string):boolean{
  const owners=this.packages.filter(p=>p.running&&existsSync(join(p.folder,kind,name)));
  return owners.every(p=>this.available(p.id));
 }
 async automaticSkills(tools:Tools):Promise<string[]>{
  const names:string[]=[];for(const item of this.packages.filter(p=>p.running&&this.available(p.id))){const module=await this.module(item);if(module?.automaticSkills)names.push(...module.automaticSkills(tools));}return names;
 }
 /** Explicit optional feature entrypoints; never import a disabled package. */
 async extension<T=unknown>(name:string,...args:any[]):Promise<T|undefined>{
  let found:((...args:any[])=>any)|undefined;
  for(const item of this.packages.filter(p=>p.running)){const module=await this.module(item);const fn=module?.extensions?.[name];if(fn){if(found)throw Error(`Duplicate extension: ${name}`);found=fn;}}
  return found?await found(...args):undefined;
 }

 private readChoices():Record<string,boolean>{
  if(!existsSync(this.configFile))return Object.create(null) as Record<string,boolean>;
  regular(this.configFile,"mods settings",128_000);const value:unknown=parse(readFileSync(this.configFile,"utf8"));if(!object(value)||Object.keys(value).some(key=>key!=="mods")||!object(value.mods))throw Error("config/mods.toml must contain only a [mods] table.");
  const result:Record<string,boolean>=Object.create(null);for(const [id,enabled]of Object.entries(value.mods)){if((!ID.test(id)&&!Object.values(legacyToolNames).includes(id))||typeof enabled!=="boolean")throw Error("config/mods.toml entries must be valid mod IDs set to true or false.");result[id]=enabled;}for(const [name,old]of Object.entries(legacyToolNames)){const id=name==="onboarding-tool"?"onboarding":name;if(result[id]===undefined&&typeof result[old]==="boolean")result[id]=result[old];}return result;
 }
 private writeChoices(choices:Record<string,boolean>):void{
  const desired={mods:Object.fromEntries(Object.entries(choices).sort(([a],[b])=>a.localeCompare(b)))};const content=existsSync(this.configFile)?configText(readFileSync(this.configFile,"utf8"),desired,{refreshGuidance:false}):"# Owner mod choices. Use WebUI Admin Apply or restart Augment to apply changes.\n"+stringify(desired);const temp=`${this.configFile}.${randomUUID()}.tmp`;
  mkdirSync(join(this.configFile,".."),{recursive:true});
  writeFileSync(temp,content,{flag:"wx",mode:0o600});renameSync(temp,this.configFile);
 }
 statuses():ModStatus[]{const choices=this.readChoices();return this.packages.map(item=>{const manifest=item.manifest,desired=manifest&&!item.error?(choices[item.id]??this.defaultEnabled(item.id)):false;return{id:item.id,friendlyName:manifest?.FriendlyName??item.id,friendlyDescription:manifest?.FriendlyDescription??"Invalid mod package.",augmentVersion:manifest?.AugmentVersion??null,version:manifest?.Version??null,components:{skills:manifest?.Skills??false,tools:manifest?.Tools??false,widgets:manifest?.Widgets??false},desired,running:item.running,pendingRestart:desired!==item.running,error:item.error??null};});}
 async setEnabled(id:string,enabled:boolean):Promise<ModStatus[]>{return this.setChoices({[id]:enabled});}
 /** Single atomic save shared by Admin and the terminal checklist. Running state stays frozen. */
 async setChoices(changes:Record<string,boolean>,expected?:Record<string,boolean>):Promise<ModStatus[]>{
  const choices=this.readChoices();
  for(const [id,enabled]of Object.entries(changes)){
   if(typeof enabled!=="boolean")throw Error("Mod enabled state must be true or false.");
   const item=this.packages.find(entry=>entry.id===id);if(!item?.manifest||item.error)throw Error("Unknown or invalid mod package.");
   if(expected&&(choices[id]??this.defaultEnabled(id))!==expected[id])throw Error("Mod choices changed while the menu was open. Reopen augment mods; nothing was saved.");
  }
  Object.assign(choices,changes);this.writeChoices(choices);return this.statuses();
 }
 async beforeTurn(tools:Tools,query:string,context:readonly Entry[]=[]):Promise<Entry[]>{
  const entries:Entry[]=[];
  for(const item of this.packages.filter(item=>item.running)){
   const module=await this.module(item);const hook=module?.onBeforeTurn;
   if(hook===undefined)continue;if(typeof hook!=="function")throw Error(`Mod ${item.id} has an invalid onBeforeTurn hook.`);
   const entry=await hook(tools,query,context);
   if(entry!==undefined){if(entry.role!=="tool"||typeof entry.content!=="string"||entry.content.length>16000)throw Error(`Mod ${item.id} returned invalid preturn evidence.`);entries.push(entry);}
  }
  return entries;
 }
 private module(item:Package):Promise<LifecycleModule>|undefined{
  const file=join(item.folder,"mod.ts");if(!existsSync(file))return;
  let module=this.modules.get(item.id);if(!module){module=import(pathToFileURL(file).href)as Promise<LifecycleModule>;this.modules.set(item.id,module);}return module;
 }
 async sessionPersistence(tools:Tools):Promise<import("./session-persistence.ts").SessionPersistence|undefined>{
  let adapter:import("./session-persistence.ts").SessionPersistence|undefined;
  for(const item of this.packages.filter(item=>item.running)){const module=await this.module(item);if(!module?.sessionPersistence)continue;const next=await module.sessionPersistence(tools);if(next){if(adapter)throw Error("Multiple conversation persistence adapters.");adapter=next;}}return adapter;
 }
 toolRoots():string[]{return this.packages.filter(item=>item.running&&item.manifest?.Tools).map(item=>join(item.folder,"tools"));}
 reservedSkillRoots():string[]{return this.packages.filter(item=>item.manifest?.Skills).map(item=>join(item.folder,"skills"));}
 skillRoots():string[]{return this.packages.filter(item=>item.running&&item.manifest?.Skills).map(item=>join(item.folder,"skills"));}
 widgets():ModWidget[]{return this.packages.filter(item=>item.running&&item.manifest?.Widgets).flatMap(item=>item.widgets.map(widget=>({...widget})));}
 allWidgetIds():string[]{return this.packages.flatMap(item=>item.widgets.map(widget=>widget.id));}
 lifecycle(event:"launch"|"new",tools:Tools):Promise<void>{
  if(event==="launch"){
   // Share pending/success/rejection. Never replay partially completed launch hooks
   // or let a second consumer mistake an attempted launch for readiness.
   return this.launchOutcome??=Promise.resolve().then(()=>this.runLifecycle(event,tools));
  }
  return this.runLifecycle(event,tools);
 }
 private async runLifecycle(event:"launch"|"new",tools:Tools):Promise<void>{
  for(const item of this.packages.filter(item=>item.running)){
   const file=join(item.folder,"mod.ts");if(!existsSync(file))continue;
   try{let module=this.modules.get(item.id);if(!module){module=import(pathToFileURL(file).href)as Promise<LifecycleModule>;this.modules.set(item.id,module);}const hook=event==="launch"?(await module).onLaunch:(await module).onNewSession;if(hook!==undefined){if(typeof hook!=="function")throw Error(`Invalid ${event} hook export.`);await hook(tools);}}
   catch(error){throw Error(`Mod ${item.id} ${event} lifecycle failed: ${boundedError(error)}`);}
  }
 }
}
