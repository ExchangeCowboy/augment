import { readFile, writeFile, rename, copyFile, rm, mkdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ToolRegistry } from "./tool-registry.ts";
import { commitConfiguration } from "./config-transaction.ts";
import { randomUUID } from "node:crypto";
import { parse, stringify } from "smol-toml";
import { loadConfig, parseConfig, TOOL_NAMES, type Config, type ProviderSettings } from "./config.ts";
import { ModRegistry } from "./mods.ts";

type Ask = (question: string) => Promise<string>;
// Update only simple provider/tool assignments; retain other sections and comments.
export function setupText(source: string, config: Config): string {
  let text = source;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  for (const [section, settings] of Object.entries({ tools: config.tools, provider: config.provider })) {
    const pattern = new RegExp(`^\\[${section}\\][^\\r\\n]*(?:\\r?\\n|$)[\\s\\S]*?(?=^\\[|$(?![\\s\\S]))`, "m");
    if (section==="tools" && Object.keys(settings).length===0) { text=text.replace(pattern,""); continue; }
    const found = text.match(pattern);
    const lines = (found?.[0] ?? `[${section}]${newline}`).split(/\r?\n/);
    const remaining = new Map(Object.entries(settings));
    const updated = lines.flatMap(line => {
      const assignment = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=.*$/);
      if (!assignment) return [line];
      const key = assignment[1];
      if (!remaining.has(key)) return [];
      const value = remaining.get(key);
      remaining.delete(key);
      return [`${key} = ${JSON.stringify(value)}`];
    });
    while (updated.at(-1) === "") updated.pop();
    for (const [key, value] of remaining) updated.push(`${key} = ${JSON.stringify(value)}`);
    const replacement = updated.join(newline) + newline + newline;
    text = found ? text.replace(pattern, () => replacement) : text + newline + replacement;
  }
  const expected=parseConfig(config);
  try {
    if (JSON.stringify(parseConfig(parse(text)))===JSON.stringify(expected)) return text;
  } catch { /* Valid unusual table/key spelling requires structural serialization. */ }
  const structure=parse(source);
  structure.provider={...config.provider};
  if (Object.keys(config.tools).length) structure.tools=Object.fromEntries(Object.entries(config.tools).filter((entry): entry is [string,boolean]=>typeof entry[1]==="boolean")); else delete structure.tools;
  text=stringify(structure);
  if(JSON.stringify(parseConfig(parse(text)))!==JSON.stringify(expected)) throw new Error("Setup could not safely write this TOML layout; nothing was saved.");
  return text;
}

export async function runSetup(file: string, ask: Ask, print: (message: string) => void, options: {installer?: boolean; fresh?: boolean; onSaved?:(files:{path:string;content:string}[])=>Promise<void>} = {}): Promise<boolean> {
  const current = await loadConfig(file);
  const productRoot=resolve(dirname(fileURLToPath(import.meta.url)),"..");
  const mods=new ModRegistry(join(productRoot,"Mods"),dirname(file));
  const registry=new ToolRegistry([join(productRoot,"tools"),...mods.toolRoots()],dirname(file));
  const names=registry.names().sort();
  const toolBefore=new Map(await Promise.all(names.map(async name=>[name,await readFile(join(dirname(file),`${name}.toml`),"utf8")] as const)));
  const selected: Record<string,boolean>={};
  const original = await readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  const source = original ?? stringify(current);
  const choose = async (label: string, fallback: string) => (await ask(`${label} [${fallback || "none"}]: `)).trim() || fallback;
  print("Augment setup — choose a model connection and tools. Ctrl+C cancels.");
  const connection = options.installer ? await choose("Connection: 1 Subscription (ChatGPT / Codex), 2 API key, 3 Local (or LAN) Model", current.provider.type === "openai-compatible" ? (current.provider.api_key_env ? "2" : "3") : "1") : undefined;
  if (connection !== undefined && !["1","2","3"].includes(connection)) throw new Error("Choose 1, 2 or 3. Nothing was saved.");
  const type = connection === undefined ? await choose("Provider (codex / openai-compatible)", current.provider.type ?? "codex") : connection === "1" ? "codex" : "openai-compatible";
  if (type !== "codex" && type !== "openai-compatible") throw new Error("Choose codex or openai-compatible.");
  if (options.installer && type === "codex") print("Subscription uses the bundled Codex dependency and your own ChatGPT login.");
  const same = type === (current.provider.type ?? "codex");
  const provider: ProviderSettings = { type };
  if (type === "openai-compatible") {
    provider.base_url = await choose("Base URL (including /v1 if required)", same ? current.provider.base_url ?? "" : "");
    const {providerURL}=await import('./provider-url.ts');
    providerURL(provider.base_url);
    const key = await choose("API key environment variable NAME (- for none)", same ? current.provider.api_key_env ?? "" : "");
    if (connection === "2" && (!key || key === "-")) throw new Error("API key choice requires an environment variable name. Nothing was saved.");
    if (key && key !== "-") {
      if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))throw new Error('Enter an environment variable name, not a key.');
      provider.api_key_env = key;
    }
    const {discoverModels}=await import('./model-discovery.ts');
    const models=await discoverModels(provider.base_url,provider.api_key_env);
    if(models.length){
      print(models.map((id,index)=>`${index+1}. ${id}`).join('\n'));
      const selected=await choose('Choose model number (m for manual)',String(Math.max(0,models.indexOf(current.provider.model??''))+1));
      if(selected!=='m'){
        if(!/^[1-9][0-9]*$/.test(selected)||!models[Number(selected)-1])throw new Error('Choose a listed model number or m for manual. Nothing was saved.');
        provider.model=models[Number(selected)-1];
      }
    }else print('Model list unavailable. Enter the model ID manually.');
  }
  if(!provider.model){
    const model = await choose("Model ID (- clears to provider default)", same ? current.provider.model ?? "" : "");
    if (model && model !== "-") provider.model = model;
  }
  const next = parseConfig({ ...current, provider });
  for (const name of names) {
    const initial: Record<string,boolean> = {dream:true,clock:true,web_read:true,web_search:true,update_memory:true,update_soul:true,run_command:true,search_history:true,cortex:false,a2a:false};
    const enabled = options.fresh && name in initial ? initial[name] : (current.tools[name] ?? registry.enabled(name));
    const answer = await choose(`Enable ${name}? (yes/no)`, enabled === false ? "no" : "yes");
    if (!["yes", "no", "y", "n"].includes(answer.toLowerCase())) throw new Error("Answer yes or no. Nothing was saved.");
    selected[name] = ["yes", "y"].includes(answer.toLowerCase());
  }
  if (next.onboarding?.first_run && (selected.load_skill === false || selected.update_soul === false || selected.complete_onboarding === false)) throw new Error("First-run onboarding needs load_skill, update_soul, and complete_onboarding. Complete onboarding before disabling them. Nothing was saved.");
  next.tools={};
  const content = setupText(source, next);
  print(`Provider: ${type}; model: ${provider.model ?? "default"}${provider.base_url ? `; endpoint: ${provider.base_url}` : ""}\nDisabled tools: ${names.filter(name => selected[name] === false).join(", ") || "none"}`);
  if ((await ask("Save these settings? (yes/no): ")).trim().toLowerCase() !== "yes") { print("Cancelled. Nothing was saved."); return false; }
  const latest = await readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (latest !== original) throw new Error("Configuration changed during setup. Run setup again; nothing was overwritten.");
  for (const name of names) if (await readFile(join(dirname(file),`${name}.toml`),"utf8")!==toolBefore.get(name)) throw new Error("Tool configuration changed during setup; nothing was overwritten.");
  const installation=basename(dirname(file))==="config" ? dirname(dirname(file)) : dirname(file);
  const backupDirectory=join(installation,"app","temp");
  await mkdir(backupDirectory,{recursive:true});
  const backup = join(backupDirectory,`augment-config-${randomUUID()}.bak`);
  if(original!==null) await copyFile(file,backup);
  const changes=[{path:file,before:original,content}];
  for(const name of names) {
    const before=toolBefore.get(name)!;
    const values=parse(before);
    if (values.enabled === selected[name]) continue; // Preserve untouched tool-owned options and comments.
    values.enabled=selected[name];
    const updated=stringify(values);
    if(parse(updated).enabled!==selected[name]) throw new Error(`Could not set ${name}.enabled; nothing was saved.`);
    changes.push({path:join(dirname(file),`${name}.toml`),before,content:updated});
  }
  await commitConfiguration(changes,backupDirectory);
  await options.onSaved?.([...changes,...(original===null?[]:[{path:backup,content:original}])]);
  print(`Saved ${file}.${original !== null ? ` Previous settings: ${backup}` : ""} Restart Augment to apply. Connection availability is checked when chat starts.`);
  return true;
}
