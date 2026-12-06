import { userTimezone, type UserTimezone } from "./user-timezone.ts";
import { parseAccess, type AccessSettings } from "./access.ts";
import { readFile } from "node:fs/promises";
import { readdirSync, lstatSync } from "node:fs";
import { extname } from "node:path";
import { parse as parseToml } from "smol-toml";
import { DEFAULT_COMPACT_AT, MAX_COMPACT_AT } from "./context.ts";

import {providerURL} from './provider-url.ts';
import { terminalAccent } from './terminal-theme.ts';
export const CONFIG_FILENAME = "augment.toml";

// Legacy switches follow registered tool folders, not unadvertised support modules.
const CORE_TOOL_NAMES = readdirSync(new URL("../tools/", import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && /^[a-z][a-z0-9_-]{0,62}$/.test(entry.name))
  .filter(entry => {
    try { lstatSync(new URL(`../tools/${entry.name}/tool.json`, import.meta.url)); return true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  })
  .map(entry => entry.name);
// Converted shipped tools retain their legacy main-config switches, including explicit disables.
export const TOOL_NAMES = [...new Set([...CORE_TOOL_NAMES,"clock","cortex","cortex-create","cortex-search","cortex-read","cortex-update","web_read","web_search","dream","remember","load-skill","load_skill","save_skill","a2a","teach","teach-agent","run_command","run-command","apply_patch","edit-file","update_soul","update-soul","update_user","update-user","complete_onboarding","onboarding-tool"])].sort();
export type ToolName = typeof TOOL_NAMES[number];
export type ToolSettings = Partial<Record<string, boolean>>;
export type ProviderSettings = { type?: "codex" | "openai-compatible"; model?: string; base_url?: string; api_key_env?: string; api_key_file?: string; vision?:boolean };
// Empty/absent provider is the durable fresh-install state. Preserve legacy model-only Codex settings.
export function providerConfigured(provider: ProviderSettings): boolean {
  return provider.type !== undefined || provider.model !== undefined;
}
export const CONFIG_GUIDANCE = "No model provider configured. Run augment config to configure Augment.";
export const DEFAULT_MAX_DECISIONS = 100;
export type SearchSettings = { provider: "duckduckgo"; result_limit: number; timeout_ms: number };
export const DEFAULT_SEARCH_SETTINGS: SearchSettings = { provider: "duckduckgo", result_limit: 5, timeout_ms: 15000 };
export type WebReadSettings = { timeout_ms: number; max_bytes: number; max_characters: number; link_limit: number };
export const DEFAULT_WEB_READ_SETTINGS: WebReadSettings = { timeout_ms: 15000, max_bytes: 2_000_000, max_characters: 16000, link_limit: 30 };
export type Config = { agent_name?:string; skill_learning?:SkillLearningSettings; user_timezone?:UserTimezone; access?: AccessSettings; terminal?: { accent: string }; webui?: boolean; tools: ToolSettings; provider: ProviderSettings; agent?: { max_decisions: number }; context?: { compact_at_characters: number }; search?: SearchSettings; web_read?: WebReadSettings; onboarding?: { first_run: boolean } };

export type SkillLearningSettings={foreground:boolean;background:boolean};
export function skillLearning(value:unknown):SkillLearningSettings {
  if(value===undefined)return {foreground:true,background:true};
  if(!object(value)||Object.keys(value).some(k=>!['foreground','background'].includes(k))||Object.values(value).some(v=>typeof v!=='boolean'))throw Error('skill_learning permits only foreground/background = true or false.');
  return {foreground:value.foreground!==false,background:value.background!==false};
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function parseConfig(value: unknown): Config {
  if (!object(value)) throw new Error("Augment config must contain named settings sections.");
  for (const key of Object.keys(value)) {
    if (key !== "agent_name" && key !== "skill_learning" && key !== "user_timezone" && key !== "access" && key !== "terminal" && key !== "webui" && key !== "tools" && key !== "provider" && key !== "onboarding" && key !== "search" && key !== "web_read" && key !== "agent" && key !== "context") throw new Error(`Unknown Augment config section: ${key}.`);
  }
  if (value.webui !== undefined && typeof value.webui !== "boolean") throw new Error("Config webui must be true or false.");
  if(value.agent_name!==undefined&&(typeof value.agent_name!=='string'||value.agent_name.length>4096))throw Error('agent_name must be a string of at most 4096 characters.');
  const terminal = value.terminal;
  if (terminal !== undefined && (!object(terminal) || Object.keys(terminal).some(key => key !== "accent"))) {
    throw new Error("Config terminal must contain only accent.");
  }
  const terminalSettings = terminal === undefined ? undefined : { accent: terminalAccent((terminal as Record<string, unknown>).accent) };
  const tools = value.tools === undefined ? {} : value.tools;
  if (!object(tools)) throw new Error("Config tools must be an object of tool names and true/false values.");
  for (const [name, enabled] of Object.entries(tools)) {
    if (!TOOL_NAMES.includes(name as ToolName)) throw new Error(`Unknown tool in config: ${name}.`);
    if (typeof enabled !== "boolean") throw new Error(`Config tools.${name} must be true or false.`);
  }
  const provider = value.provider === undefined ? {} : value.provider;
  if (!object(provider)) throw new Error("Config provider must be an object.");
  for (const key of Object.keys(provider)) {
    if (!["type", "model", "base_url", "api_key_env", "api_key_file", "vision"].includes(key)) throw new Error(`Unknown provider setting: ${key}.`);
  }
  if (provider.model !== undefined && (typeof provider.model !== "string" || !provider.model.trim())) {
    throw new Error("Config provider.model must be a nonempty model ID string.");
  }
  if(provider.vision!==undefined&&typeof provider.vision!=="boolean")throw Error("provider.vision must be boolean.");
  const onboarding = value.onboarding;
  if (provider.type !== undefined && provider.type !== "codex" && provider.type !== "openai-compatible") throw new Error("Unknown provider type.");
  if (provider.api_key_env !== undefined && (typeof provider.api_key_env !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(provider.api_key_env))) throw new Error("provider.api_key_env must be an environment variable name, never a key.");
  if (provider.api_key_file !== undefined && (typeof provider.api_key_file !== "string" || !provider.api_key_file.startsWith("/") || /[\x00-\x1f\x7f]/.test(provider.api_key_file))) throw new Error("provider.api_key_file must be an absolute private credential file path.");
  if(provider.api_key_env && provider.api_key_file) throw new Error("Choose one API key source.");
  if (provider.base_url !== undefined) {
    if (typeof provider.base_url !== "string") throw new Error("provider.base_url must be a URL.");
    providerURL(provider.base_url);
  }
  if (provider.type === "openai-compatible" && (!provider.model || !provider.base_url)) throw new Error("The openai-compatible provider requires model and base_url.");
  if ((provider.type ?? "codex") === "codex" && (provider.base_url !== undefined || provider.api_key_env !== undefined || provider.api_key_file !== undefined)) throw new Error("HTTP connection settings require type = openai-compatible.");
  const context = value.context;
  if (context !== undefined && (!object(context) || Object.keys(context).some(key => key !== "compact_at_characters") ||
    (context.compact_at_characters !== undefined && (typeof context.compact_at_characters !== "number" || !Number.isInteger(context.compact_at_characters) || context.compact_at_characters < 16_000 || context.compact_at_characters > MAX_COMPACT_AT)))) {
    throw new Error(`Config context.compact_at_characters must be an integer from 16000 to ${MAX_COMPACT_AT}.`);
  }
  const agent = value.agent;
  if (agent !== undefined && (!object(agent) || Object.keys(agent).some(key => key !== "max_decisions") ||
    (agent.max_decisions !== undefined && (typeof agent.max_decisions !== "number" || !Number.isSafeInteger(agent.max_decisions) || agent.max_decisions < 1)))) {
    throw new Error("Config agent must contain only max_decisions, a positive safe integer.");
  }
  if (onboarding !== undefined && (!object(onboarding) || Object.keys(onboarding).some(key => key !== "first_run") || typeof onboarding.first_run !== "boolean")) {
    throw new Error("Config onboarding must contain first_run = true or false.");
  }
  const webRead = value.web_read;
  let webReadSettings: WebReadSettings | undefined;
  if (webRead !== undefined) {
    if (!object(webRead)) throw new Error("Config web_read must be an object.");
    for (const key of Object.keys(webRead)) {
      if (!Object.hasOwn(DEFAULT_WEB_READ_SETTINGS, key)) throw new Error(`Unknown web_read setting: ${key}.`);
    }
    for (const [key, maximum] of [["timeout_ms", 60000], ["max_bytes", 5_000_000], ["max_characters", 50000], ["link_limit", 100]] as const) {
      const setting = webRead[key];
      if (setting !== undefined && (typeof setting !== "number" || !Number.isInteger(setting) || setting < 1 || setting > maximum)) {
        throw new Error(`Config web_read.${key} must be an integer from 1 to ${maximum}.`);
      }
    }
    webReadSettings = { ...DEFAULT_WEB_READ_SETTINGS, ...webRead } as WebReadSettings;
  }
  const search = value.search;
  let searchSettings: SearchSettings | undefined;
  if (search !== undefined) {
    if (!object(search)) throw new Error("Config search must be an object.");
    for (const key of Object.keys(search)) {
      if (!Object.hasOwn(DEFAULT_SEARCH_SETTINGS, key)) throw new Error(`Unknown search setting: ${key}.`);
    }
    if (search.provider !== undefined && search.provider !== "duckduckgo") throw new Error('Config search.provider must be "duckduckgo".');
    for (const [key, maximum] of [["result_limit", 10], ["timeout_ms", 60000]] as const) {
      const setting = search[key];
      if (setting !== undefined && (typeof setting !== "number" || !Number.isInteger(setting) || setting < 1 || setting > maximum)) {
        throw new Error(`Config search.${key} must be an integer from 1 to ${maximum}.`);
      }
    }
    searchSettings = { ...DEFAULT_SEARCH_SETTINGS, ...search } as SearchSettings;
  }
  const zone=userTimezone(value.user_timezone);
  return { ...(typeof value.agent_name==='string'?{agent_name:value.agent_name}:{}), skill_learning:skillLearning(value.skill_learning), ...(zone?{user_timezone:zone}:{}), access: parseAccess(value.access), ...(terminalSettings ? { terminal: terminalSettings } : {}), webui: value.webui !== false, ...(context === undefined ? {} : { context: { compact_at_characters: (context as { compact_at_characters?: number }).compact_at_characters ?? DEFAULT_COMPACT_AT } }), ...(agent === undefined ? {} : { agent: { max_decisions: (agent as { max_decisions?: number }).max_decisions ?? DEFAULT_MAX_DECISIONS } }), ...(searchSettings ? { search: searchSettings } : {}), ...(onboarding === undefined ? {} : { onboarding: { first_run: (onboarding as Record<string, unknown>).first_run as boolean } }), tools: { ...tools } as ToolSettings, provider: {
    ...(typeof provider.vision === "boolean" ? {vision:provider.vision} : {}),
    ...(typeof provider.model === "string" ? { model: provider.model } : {}),
    ...(provider.type ? { type: provider.type as ProviderSettings["type"] } : {}),
    ...(typeof provider.base_url === "string" ? { base_url: provider.base_url } : {}),
    ...(typeof provider.api_key_env === "string" ? { api_key_env: provider.api_key_env } : {}),
    ...(typeof provider.api_key_file === "string" ? { api_key_file: provider.api_key_file } : {}),
  }, ...(webReadSettings ? { web_read: webReadSettings } : {}) };
}
export async function loadConfig(file: string): Promise<Config> {
  let content: string;
  try { content = await readFile(file, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      // Preserve existing installations' settings if only the older JSON exists.
      if (extname(file) === ".toml") return loadConfig(file.slice(0, -5) + ".json");
      return parseConfig({});
    }
    throw error;
  }
  try {
    const text = content.replace(/^\uFEFF/, "");
    return parseConfig(extname(file) === ".toml" ? parseToml(text) : JSON.parse(text));
  }
  catch (error) {
    throw new Error(`Invalid configuration in ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
