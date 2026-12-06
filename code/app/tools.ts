import { AccessPolicy, withAccessLock } from "./access.ts";
import { randomUUID } from "node:crypto";
import type { Arguments, Entry, ToolResult, ToolSpec } from "./types.ts";
import { Skills } from "./skills.ts";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ToolRegistry } from "./tool-registry.ts";
import { parseConfig, type ToolSettings, type SearchSettings, type WebReadSettings } from "./config.ts";



import { ModRegistry } from "./mods.ts";
import { DiagnosticTrace, diagnosticLabel, safeDiagnosticError, type DiagnosticsRecorder } from "./diagnostics.ts";

import { legacyToolNames } from "./tool-aliases.ts";
import {bootstrapDescription, requireUsageSkills, usageSkills, usageInstructions} from "./tool-usage.ts";
export class Tools {
  skills: Skills;
  cwd: string;
  root: string;
  registry: ToolRegistry;
  settings: ToolSettings;
  requiredCommandSkill?: string;
  loaded = new Map<string, string>();
  soulFile: string;
  userFile: string;
  overrideFile: string;
  // Compatibility observation reads durable package availability, never per-chat completion.
  get onboardingPending():boolean{return false;}
  automaticSkills():Promise<string[]>{return (this.mods?.automaticSkills(this)??Promise.resolve([])).then(names=>names.filter(name=>!["onboarding-skill","personal-onboarding"].includes(name)));}
  access(){return new AccessPolicy(this.root);}
  checkAccess(path:string,write=false){return this.access().check(path,write);}
  search?: SearchSettings;
  searchFetch?: typeof fetch;
  webReadSettings?: WebReadSettings;
  webReadFetch?: typeof fetch;
  mods?: ModRegistry;
  sessionId:string=randomUUID();
  currentOwnerMessage?:string;
  afterDelivery?:(success:boolean)=>void;
  backupDisplay?:{notice:(message:string)=>void;docked:()=>boolean};
  reviewCapture?:(history:Entry[])=>Promise<void>;
  /** Installed only by interactive owner terminal. No model-visible secret arguments/results. */
  privateInteraction?: <T>(work:(signal?:AbortSignal)=>Promise<T>)=>Promise<T>;
  turnSignal?:AbortSignal;
  private persistence?:Promise<import("./session-persistence.ts").SessionPersistence|undefined>;
  private diagnosticsRecorder?:Promise<DiagnosticsRecorder|undefined>;
  diagnosticTrace=new DiagnosticTrace();
  diagnostics():Promise<DiagnosticsRecorder|undefined>{return this.diagnosticsRecorder??=this.mods?.extension<DiagnosticsRecorder>("diagnostics",this).catch(()=>undefined)??Promise.resolve(undefined);}
  setDiagnosticTrace(trace:DiagnosticTrace):void{this.diagnosticTrace=trace;}
  frontendDelivery(frontend:"terminal"|"webui"|"avatar",status:"completed"|"failed",replyCharacters?:number):void{this.afterDelivery?.(status==="completed");this.diagnosticTrace.emit("frontend_delivery",{frontend,status,...(replyCharacters===undefined?{}:{replyCharacters})});}
  async startDiagnosticTurn(turnId:string):Promise<DiagnosticTrace>{const trace=new DiagnosticTrace(await this.diagnostics(),{sessionId:this.sessionId,turnId});this.diagnosticTrace=trace;return trace;}
  sessionPersistence(){return this.persistence??=this.mods?.sessionPersistence(this)??Promise.resolve(undefined);}
  async record(history:Entry[],complete=false){const adapter=await this.sessionPersistence();if(!adapter){await this.reviewCapture?.(history);return;}if(!this.sessionId)throw Error("Session identity missing before recording.");const started=performance.now();this.diagnosticTrace.emit("memory_write_started",{operation:"conversation",historyEntries:history.length,complete});try{await adapter.save(this.sessionId,history,complete);await this.reviewCapture?.(history);if(adapter.retain){const retained=await adapter.retain(this.sessionId,history);history.splice(0,history.length,...retained);}this.diagnosticTrace.emit("memory_write_completed",{operation:"conversation",durationMs:performance.now()-started,historyEntries:history.length,complete});}catch(error){this.diagnosticTrace.emit("memory_write_failed",{operation:"conversation",durationMs:performance.now()-started,complete,error:safeDiagnosticError(error)});throw error;}}

  constructor(options: { skills: Skills; cwd: string; settings?: ToolSettings; requiredCommandSkill?: string; firstRun?: boolean; search?: SearchSettings; searchFetch?: typeof fetch; webRead?: WebReadSettings; webReadFetch?: typeof fetch; toolRoot?: string; mods?: ModRegistry|false }) {
    this.skills=options.skills; this.cwd=options.cwd; this.root=dirname(dirname(this.skills.root));
    this.settings={...options.settings}; this.requiredCommandSkill=options.requiredCommandSkill;
    const productRoot=resolve(dirname(fileURLToPath(import.meta.url)),"..");
    this.mods=options.mods===false?undefined:options.mods??(options.toolRoot?undefined:new ModRegistry(join(productRoot,"mods"),join(this.root,"config")));
    this.skills.addRoots(this.mods?.skillRoots()??[]);
    this.skills.reserveRoots(this.mods?.reservedSkillRoots()??[]);
    this.registry=new ToolRegistry([options.toolRoot ?? join(productRoot,"tools"),...(this.mods?.toolRoots()??[])],join(this.root,"config"));
    this.soulFile=join(this.root,"identity","soul.md");
    this.userFile=join(this.root,"identity","user.md");
    this.overrideFile=join(this.root,"identity","souloverride.md");
    this.skills.visible=name=>!["onboarding-skill","personal-onboarding"].includes(name)&&(this.mods?.allowsComponent("skills",name)??true);
    const settings=(name:string) => { const {enabled,...values}=this.registry.settings(name); return values; };
    this.search=options.search ?? (this.registry.has("web_search") ? parseConfig({search:settings("web_search")}).search : undefined);
    this.webReadSettings=options.webRead ?? (this.registry.has("web_read") ? parseConfig({web_read:settings("web_read")}).web_read : undefined);
    this.searchFetch=options.searchFetch; this.webReadFetch=options.webReadFetch;
  }
  beginTurn(): void { this.loaded.clear(); this.currentOwnerMessage=undefined; }
  enabled(name: string): boolean { return !["onboarding-tool","complete_onboarding"].includes(name) && this.settings[name] !== false && (!["cortex-create","cortex-search","cortex-read","cortex-update"].includes(name) || this.settings.cortex !== false) && this.settings[legacyToolNames[name]] !== false && (this.mods?.allowsComponent("tools",name)??true) && this.registry.enabled(name); }
  toolConfig(name: string): Record<string, unknown> { return this.registry.settings(name); }
  /** Disposable owner-only mod evidence. Never used by the restricted peer runner. */
  async beforeTurnSnapshots(query: string): Promise<Entry[]> {
    return await this.mods?.beforeTurn(this, query) ?? [];
  }
  /** Owner model evidence only: no dispatcher, worker, listener or persistent history. */
  async inboundSnapshot(): Promise<Entry | undefined> {
    return await this.mods?.extension<Entry>("inboundSnapshot",this);
  }
  async lifecycle(event:"launch"|"new"):Promise<void>{await this.mods?.lifecycle(event,this);}
  /** Shared freshness check; never records a model-visible load. */
  async requireSkills(names: string[]): Promise<void> {
    await requireUsageSkills(names,{readerEnabled:this.enabled('load-skill'),loaded:this.loaded,load:name=>this.skills.load(name)});
  }
  usageSkills(name: string, args:Arguments={}): string[] {
    return usageSkills({name,usageSkill:this.registry.usageSkill(name)},this.registry.requiresCommandSkill(name,args) && this.requiredCommandSkill ? [this.requiredCommandSkill] : []);
  }
  async requireToolUsage(name: string, args:Arguments={}): Promise<void> {
    if (!this.enabled(name)) throw Error(`Tool ${name} is disabled by configuration; no operation was executed.`);
    const names = this.usageSkills(name,args);
    if (names.length) await this.requireSkills(names);
  }
  specs(): ToolSpec[] {
    return this.registry.specs().filter(tool=>this.enabled(tool.name)).map(tool=>{
      if (tool.name === 'load-skill') return {...tool, description:tool.description+' '+bootstrapDescription+(this.mods?.statuses().some(mod=>mod.id==='skill-management' && mod.running)?' Load skill-management for creating, saving or updating skills, or guidance on custom-skill use.':'')};
      let guide: string;
      try { guide = usageInstructions(this.usageSkills(tool.name)); }
      catch(error) { return {...tool,description:tool.description+' Unavailable: '+(error instanceof Error?error.message:'Invalid prerequisite metadata; ask the tool author to repair tool.json.')}; }
      const commandRule=this.registry.commandSkill(tool.name);
      const extra=this.requiredCommandSkill&&Array.isArray(commandRule) ? ` Additionally required for actions ${commandRule.join(', ')}: ${usageInstructions([this.requiredCommandSkill])}.` : '';
      return {...tool,description:tool.description+` Required before execution this owner turn: ${guide}. Reload after guide changes; enforced by dispatch.`+extra};
    });
  }
  async execute(name:string,args:Arguments): Promise<ToolResult> {
    if(this.turnSignal?.aborted)return {ok:false,error:'Turn interrupted before tool dispatch; no action executed.'};
    const started=performance.now(),trace=this.diagnosticTrace.child({toolId:this.diagnosticTrace.id()});
    trace.emit("tool_dispatch_started",{toolName:diagnosticLabel(name),argumentKeyCount:Object.keys(args).length});
    try {
      if (!this.registry.has(name)) throw new Error(`Unknown tool: ${name}.`);
      if (!this.enabled(name)) throw new Error(`Tool ${name} is disabled by configuration. Enable it in config/${name}.toml and restart Augment to use it.`);
      const result=await withAccessLock(this.root,true,()=>this.turnSignal?.aborted?Promise.resolve({ok:false,error:'Turn interrupted before tool dispatch; no action executed.'}):this.registry.execute(name,args,this));
      trace.emit(result.ok?"tool_dispatch_completed":"tool_dispatch_failed",{toolName:diagnosticLabel(name),durationMs:performance.now()-started,ok:result.ok,...(!result.ok?{error:safeDiagnosticError(new Error(result.error??"Tool failed"))}:{})});return result;
    } catch(error) { trace.emit("tool_dispatch_failed",{toolName:diagnosticLabel(name),durationMs:performance.now()-started,ok:false,error:safeDiagnosticError(error)});return {ok:false,error:error instanceof Error ? error.message : String(error)}; }
  }
}
