import type { Arguments, Entry, ToolResult, ToolSpec } from "./types.ts";
import { Skills } from "./skills.ts";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ToolRegistry } from "./tool-registry.ts";
import { parseConfig, type ToolSettings, type SearchSettings, type WebReadSettings, type MemorySettings } from "./config.ts";
import type { SearchFetch } from "../tools/web_search/web-search.ts";
import { MemoryStore } from "./memory-store.ts";
import { ExperienceStore } from "./experience.ts";
import { ModRegistry } from "./mods.ts";

export const ONBOARDING_SKILL = "personal-onboarding";
export class Tools {
  skills: Skills;
  cwd: string;
  root: string;
  registry: ToolRegistry;
  settings: ToolSettings;
  requiredCommandSkill?: string;
  loaded = new Map<string, string>();
  deferredMemoryQuestions = new Set<number>();
  soulFile: string;
  memoryFile: string;
  userFile: string;
  overrideFile: string;
  onboardingPending: boolean;
  search?: SearchSettings;
  searchFetch?: SearchFetch;
  webReadSettings?: WebReadSettings;
  webReadFetch?: typeof fetch;
  memories: MemoryStore;
  experiences: ExperienceStore;
  mods?: ModRegistry;
  constructor(options: { skills: Skills; cwd: string; settings?: ToolSettings; requiredCommandSkill?: string; firstRun?: boolean; memory?: MemorySettings; search?: SearchSettings; searchFetch?: SearchFetch; webRead?: WebReadSettings; webReadFetch?: typeof fetch; toolRoot?: string; mods?: ModRegistry|false }) {
    this.skills=options.skills; this.cwd=options.cwd; this.root=dirname(this.skills.root);
    this.settings={...options.settings}; this.requiredCommandSkill=options.requiredCommandSkill;
    const productRoot=resolve(dirname(fileURLToPath(import.meta.url)),"..");
    this.mods=options.mods===false?undefined:options.mods??(options.toolRoot?undefined:new ModRegistry(join(productRoot,"Mods"),join(this.root,"config")));
    this.skills.addRoots(this.mods?.skillRoots()??[]);
    this.registry=new ToolRegistry([options.toolRoot ?? join(productRoot,"tools"),...(this.mods?.toolRoots()??[])],join(this.root,"config"));
    this.soulFile=join(this.root,"identity","soul.md");
    this.userFile=join(this.root,"identity","user.md");
    this.overrideFile=join(this.root,"identity","souloverride.md");
    this.memoryFile=join(this.root,"memory","memory.md");
    this.onboardingPending=options.firstRun ?? false;
    const settings=(name:string) => { const {enabled,...values}=this.registry.settings(name); return values; };
    this.search=options.search ?? (this.registry.has("web_search") ? parseConfig({search:settings("web_search")}).search : undefined);
    this.webReadSettings=options.webRead ?? (this.registry.has("web_read") ? parseConfig({web_read:settings("web_read")}).web_read : undefined);
    const memory=options.memory ?? (this.registry.has("memory_indexer") ? parseConfig({memory:settings("memory_indexer")}).memory : undefined);
    this.searchFetch=options.searchFetch; this.webReadFetch=options.webReadFetch;
    this.memories=new MemoryStore(this.root,memory?.excluded_session_prefixes);
    this.experiences=new ExperienceStore(this.root);
    this.experiences.toolDirectory=join(this.root,"tools","dream");
  }
  beginTurn(): void { this.loaded.clear(); this.deferredMemoryQuestions.clear(); }
  enabled(name: string): boolean { return this.settings[name] !== false && this.registry.enabled(name); }
  toolConfig(name: string): Record<string, unknown> { return this.registry.settings(name); }
  /** Disposable owner-only reference evidence. Never used by the restricted peer runner. */
  async cortexSnapshot(query: string): Promise<Entry | undefined> {
    if (!this.enabled("cortex") || this.toolConfig("cortex").automatic === false) return undefined;
    try {
      const { searchDocuments } = await import("../tools/cortex/store.ts");
      const data = searchDocuments(this.root, query.slice(0, 2000));
      if (!data.matches.length) return undefined;
      const content = JSON.stringify({ name: "cortex_reference", ok: true, data });
      if (content.length > 16000) throw new Error("Reference budget exceeded.");
      return { role: "tool", content };
    } catch {
      return { role: "tool", content: JSON.stringify({ name: "cortex_reference", ok: false,
        error: "Local reference unavailable; this is unknown, not proof of absence. Do not invent missing facts." }) };
    }
  }
  /** Owner model evidence only: no dispatcher, worker, listener or persistent history. */
  async inboundSnapshot(): Promise<Entry | undefined> {
    if (!this.enabled("a2a")) return undefined;
    const unavailable = (): Entry => ({ role: "tool", content: JSON.stringify({
      name: "a2a_inbound_snapshot", ok: false,
      error: "Local inbound snapshot unavailable. Received messages are unknown, not absent. Do not infer delivery or completion; use the owner-local inbox when available."
    }) });
    try {
      const { readInbox } = await import("../tools/a2a/inbox.ts");
      const data = readInbox(this.root, this.toolConfig("a2a") as unknown as import("../tools/a2a/config.ts").A2AConfig, { limit: 10 });
      const content = JSON.stringify({ name: "a2a_inbound_snapshot", ok: true, data });
      // A hard whole-entry bound also covers identifiers/metadata and JSON escaping.
      if (content.length > 32000) return unavailable();
      if ((data as { total: number }).total === 0) return undefined;
      return { role: "tool", content };
    } catch { return unavailable(); } // Never expose paths, configs, credentials or raw database errors.
  }
  async lifecycle(event:"launch"|"new"):Promise<void>{await this.mods?.lifecycle(event,this);}
  specs(): ToolSpec[] {
    return this.registry.specs().filter(tool=>this.enabled(tool.name)).map(tool=>tool.name==="run_command" && this.requiredCommandSkill ? {...tool,description:tool.description+` First load ${this.requiredCommandSkill} during this user turn; the current skill version is enforced.`} : tool);
  }
  async execute(name:string,args:Arguments): Promise<ToolResult> {
    try {
      if (!this.registry.has(name)) throw new Error(`Unknown tool: ${name}.`);
      if (!this.enabled(name)) throw new Error(`Tool ${name} is disabled by configuration. Enable it in config/${name}.toml and restart Augment to use it.`);
      return await this.registry.execute(name,args,this);
    } catch(error) { return {ok:false,error:error instanceof Error ? error.message : String(error)}; }
  }
}
