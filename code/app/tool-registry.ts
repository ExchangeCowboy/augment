import { readdirSync, readFileSync, existsSync, copyFileSync, mkdirSync, writeFileSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parse, stringify } from "smol-toml";
import type { Arguments, ToolResult, ToolSpec } from "./types.ts";
import type { Tools } from "./tools.ts";
import { legacyToolNames } from "./tool-aliases.ts";

type Manifest = ToolSpec & { entry: string; defaults: Record<string, unknown> };
type ToolModule = { execute(context: Tools, args: Arguments): Promise<ToolResult> };
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }

/** Discover inert metadata first. Never execute an unselected/disabled tool module. */
export class ToolRegistry {
  private cortexConfig?: Record<string, unknown>;
  private entries = new Map<string, { manifest: Manifest; path: string; config: Record<string, unknown>; module?: Promise<ToolModule> }>();
  constructor(directories: string | string[], configDirectory: string) {
    mkdirSync(configDirectory, { recursive: true });
    const configRoot = realpathSync(configDirectory);
    for (const directory of Array.isArray(directories) ? directories : [directories]) {
    if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) throw new Error(`Invalid tool root: ${directory}.`);
    for (const child of readdirSync(directory, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
      if (child.name.startsWith(".")) continue;
      if (child.isSymbolicLink()) throw new Error(`Tool symlink is not allowed: ${child.name}.`);
      if (!child.isDirectory()) continue;
      const folder = join(directory, child.name);
      if (!/^[a-z][a-z0-9_-]{0,62}$/.test(child.name)) throw new Error(`Invalid tool directory: ${child.name}.`);
      const metadata = join(folder, "tool.json");
      // A support-only foundation is not a registered tool. Do not seed config,
      // advertise or import it until a complete dispatcher manifest is supplied.
      let metadataStat;
      try { metadataStat = lstatSync(metadata); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      if (metadataStat.isSymbolicLink() || metadataStat.size > 128000) throw new Error(`Invalid tool metadata: ${child.name}.`);
      const value: unknown = JSON.parse(readFileSync(metadata, "utf8"));
      if (!object(value) || value.name !== child.name || typeof value.description !== "string" || !value.description.trim() || !object(value.parameters) || value.parameters.type !== "object" || typeof value.entry !== "string" || !/^[a-z][a-z0-9_-]*\.ts$/.test(value.entry) || !object(value.defaults) || typeof value.defaults.enabled !== "boolean") throw new Error(`Invalid tool metadata or entry path: ${child.name}.`);
      const manifest = value as Manifest;
      // The four focused tools retain the pre-split owner-wide Cortex switches.
      // This is configuration only: no combined tool is registered or advertised.
      if (["cortex-create","cortex-search","cortex-read","cortex-update"].includes(manifest.name) && !this.cortexConfig) {
        const groupFile=join(configRoot,"cortex.toml");
        try { writeFileSync(groupFile,"enabled = true\nautomatic = false\n",{flag:"wx",mode:0o600}); }
        catch(error) { if((error as NodeJS.ErrnoException).code!=="EEXIST")throw error; }
        if(lstatSync(groupFile).isSymbolicLink()||!lstatSync(groupFile).isFile())throw Error("Invalid Cortex settings.");
        const supplied=parse(readFileSync(groupFile,"utf8"));
        if(typeof supplied.enabled!=="boolean"||Object.keys(supplied).some(key=>!["enabled","automatic"].includes(key)||typeof supplied[key]!=="boolean"))throw Error("Invalid Cortex settings.");
        this.cortexConfig={enabled:true,automatic:false,...supplied};
      }
      const path = join(folder,manifest.entry);
      if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink() || !realpathSync(path).startsWith(realpathSync(folder)+sep)) throw new Error(`Tool entry escapes its directory: ${child.name}.`);
      const configFile = join(configRoot, `${manifest.name}.toml`);
      const oldName=legacyToolNames[manifest.name];
      if(oldName && !existsSync(configFile) && existsSync(join(configRoot,`${oldName}.toml`))){
        const legacy=join(configRoot,`${oldName}.toml`);if(lstatSync(legacy).isSymbolicLink()||!lstatSync(legacy).isFile())throw Error("Invalid legacy skill reader settings.");
        copyFileSync(legacy,configFile);
      }
      try { writeFileSync(configFile, `# ${manifest.name} settings. Existing settings are never overwritten.\n${stringify(manifest.defaults as Parameters<typeof stringify>[0])}`, { flag: "wx", mode: 0o600 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      if (lstatSync(configFile).isSymbolicLink() || !lstatSync(configFile).isFile()) throw new Error(`Tool config symlink or invalid file: ${manifest.name}.`);
      const supplied = parse(readFileSync(configFile,"utf8"));
      if (typeof supplied.enabled !== "boolean") throw new Error(`Tool ${manifest.name}: enabled must be true or false.`);
      for (const key of manifest.name==="a2a"?[]:Object.keys(supplied)) {
        if (!Object.hasOwn(manifest.defaults,key)) throw new Error(`Unknown ${manifest.name} setting: ${key}.`);
        const expected=manifest.defaults[key], actual=supplied[key];
        if (Array.isArray(expected) ? !Array.isArray(actual) || !actual.every(v=>typeof v==="string") : typeof actual !== typeof expected) throw new Error(`Invalid ${manifest.name} setting: ${key}.`);
      }
      const config={...manifest.defaults,...supplied};
      if(manifest.name==="remember"){
        if(!['economy','unlimited'].includes(String(config.token_mode)))throw Error('remember.token_mode must be economy or unlimited.');
        for(const key of ['user_updates','soul_updates','automatic_updates'])if(typeof config[key]!=='boolean')throw Error(`remember.${key} must be boolean.`);
      }
      if (manifest.name==="dream") {
        if (!Number.isSafeInteger(config.max_batches) || Number(config.max_batches)<1) throw new Error("dream.max_batches must be a positive safe integer.");
        if (!Number.isSafeInteger(config.timeout_seconds) || Number(config.timeout_seconds)<1 || Number(config.timeout_seconds)>3600) throw new Error("dream.timeout_seconds must be an integer from 1 to 3600.");
      }
      if (this.entries.has(manifest.name)) throw new Error(`Duplicate tool registration collision: ${manifest.name}.`);
      this.entries.set(manifest.name,{manifest,path,config});
    }
    }
  }
  names(): string[] { return [...this.entries.keys()]; }
  has(name: string): boolean { return this.entries.has(name); }
  enabled(name: string): boolean {
    if(name==="cortex" && this.cortexConfig)return this.cortexConfig.enabled===true;
    return this.entries.get(name)?.config.enabled===true && (!["cortex-create","cortex-search","cortex-read","cortex-update"].includes(name)||this.cortexConfig?.enabled===true);
  }
  settings(name: string): Record<string, unknown> { return { ...(name==="cortex" && this.cortexConfig ? this.cortexConfig : this.entries.get(name)?.config) }; }
  usageSkill(name: string): string | undefined { return this.entries.get(name)?.manifest.usageSkill; }
  commandSkill(name: string): true | string[] | undefined {
    const rule=this.entries.get(name)?.manifest.commandSkill;
    if(rule!==undefined&&rule!==true&&(!Array.isArray(rule)||!rule.length||rule.some(action=>typeof action!=='string'||!/^[a-z][a-z0-9_-]{0,62}$/.test(action))))throw Error(`Tool ${name} has invalid commandSkill metadata. Ask its author to use true or a nonempty array of exact action names; no operation was executed.`);
    return rule;
  }
  requiresCommandSkill(name:string,args:Arguments):boolean { const rule=this.commandSkill(name);return rule===true||Array.isArray(rule)&&typeof args.action==='string'&&rule.includes(args.action); }
  specs(): ToolSpec[] {
    return [...this.entries.values()].filter(entry=>this.enabled(entry.manifest.name)).map(({manifest})=>({name:manifest.name,description:manifest.description,parameters:manifest.parameters,usageSkill:manifest.usageSkill}));
  }
  async execute(name: string, args: Arguments, context: Tools): Promise<ToolResult> {
    const entry=this.entries.get(name);
    if (!entry) throw new Error(`Unknown tool: ${name}.`);
    if (!entry.config.enabled) throw new Error(`Tool ${name} is disabled in config/${name}.toml.`);
    // Gate before importing executable code or opening stores/connections.
    await context.requireToolUsage(name,args);
    entry.module ??= import(pathToFileURL(resolve(entry.path)).href) as Promise<ToolModule>;
    const module=await entry.module;
    if (typeof module.execute !== "function") throw new Error(`Tool ${name} must export execute(context, args).`);
    const result=await module.execute(context,args);
    if (!result || typeof result.ok!=="boolean") throw new Error(`Tool ${name} returned an invalid result.`);
    return result;
  }
}
