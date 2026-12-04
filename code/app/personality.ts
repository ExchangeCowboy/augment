import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { validateSoul } from "./soul.ts";
import { validateUserProfile } from "./user-profile.ts";
import {loadConfig} from './config.ts';

/** Only this owned context block follows agent_name; owner identity stays intact. */
export function configuredNameBlock(before:string,name?:string):string {
  const start='<!-- augment:name:start -->',end='<!-- augment:name:end -->';
  const resolved=name?.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();
  const block=resolved?`${start}\nYour name is ${resolved}.\n${end}`:'';
  const s=before.indexOf(start),e=before.indexOf(end);
  if(s<0&&e<0)return block?before+'\n\n'+block+'\n':before;
  if(s<0||e<s||before.indexOf(start,s+start.length)>=0||before.indexOf(end,e+end.length)>=0)throw Error('Malformed configured name block; identity was not replaced.');
  return before.slice(0,s)+block+before.slice(e+end.length);
}

/** Editable behavior lives in Markdown, not in application source. */
export async function loadPersonality(directory: string): Promise<string> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map(entry => entry.name).sort();
  if (!files.length) throw new Error(`No personality Markdown files found in ${directory}.`);
  const parts = [];
  for (const file of files) {
    let raw = await readFile(join(directory, file), "utf8");
    if(file.toLowerCase()==='augment.md'){
      let name:string|undefined;
      try{name=(await loadConfig(join(directory,'..','config','augment.toml'))).agent_name;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      raw=configuredNameBlock(raw,name);
    }
    if (file.toLowerCase() === "soul.md") validateSoul(raw);
    if (file.toLowerCase() === "user.md") validateUserProfile(raw);
    const content = raw.trim();
    if (!content && file.toLowerCase() === "souloverride.md") { parts.push("# SoulOverride.md\nNo owner overrides."); continue; }
    if (!content) throw new Error(`Personality file is empty: ${file}.`);
    parts.push(`<!-- ${file} -->\n${content}`);
  }
  return parts.join("\n\n");
}
