import { migrateCustomSkills } from "./custom-skills.ts";
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, realpath } from "node:fs/promises";
import { join, relative, isAbsolute } from "node:path";

export type Skill = { name: string; description: string; hash: string; content: string };
const validName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function checkName(name: string): void {
  if (!validName.test(name) || name.length > 63) throw new Error("Use a lowercase skill name with hyphens, under 64 characters.");
}
function scalar(text: string): string {
  if (!text.startsWith('"')) return text;
  try { return JSON.parse(text) as string; }
  catch { throw new Error("Invalid double-quoted frontmatter string; use a JSON string."); }
}
export function parseSkill(content: string): Skill {
  if (content.length > 32_000) throw new Error("Skill exceeds 32,000 characters; move detail to references.");
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (!frontmatter) throw new Error("Skill requires YAML frontmatter.");
  const get = (key: string) => {
    const match = new RegExp(`^${key}: (.+)$`, "m").exec(frontmatter[1]);
    if (!match) throw new Error(`Skill requires ${key}.`);
    const value = scalar(match[1].trim());
    if (typeof value !== "string" || !value.trim()) throw new Error(`Invalid ${key}.`);
    return value;
  };
  const name = get("name"), description = get("description");
  checkName(name);
  if (description.length > 400) throw new Error("Keep the skill description under 400 characters.");
  if (!content.slice(frontmatter[0].length).trim()) throw new Error("Skill body is empty.");
  return { name, description, content, hash: createHash("sha256").update(content).digest("hex") };
}

// Only document validation is recoverable. Registry, I/O and containment errors
// keep their existing hard-failure semantics.
class InvalidSkillDocument extends Error {
  file: string;
  owner: boolean;
  constructor(file: string, owner: boolean, reason: string) {
    super(`Invalid skill ${JSON.stringify(file)}: ${reason}`);
    this.file = file; this.owner = owner;
  }
}
export class Skills {
  diagnostics: { file: string; error: string }[] = [];
  visible: (name:string)=>boolean = ()=>true;
  root: string;
  revisions: string;
  private additionalRoots: string[] = [];
  private reservedRoots:string[]=[];
  reserveRoots(roots:string[]){this.reservedRoots.push(...roots);}
  async reservedName(name:string):Promise<boolean>{for(const root of [...this.additionalRoots,...this.reservedRoots])try{await readFile(join(root,name,"SKILL.md"));return true;}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}return false;}
  constructor(root: string, revisions: string) { const library=basename(root)==="custom"?join(root,".."):root;this.root=migrateCustomSkills(library);this.revisions=join(this.root,".revisions");this.additionalRoots=[library]; }
  addRoots(roots: string[]): void { for (const root of roots) if (!this.additionalRoots.includes(root)) this.additionalRoots.push(root); }
  /** Core learning policy, independent of optional reader/authoring-guide mods. */
  guidance(options: { reader: boolean; writer: boolean; writable: boolean; management: boolean; automatic?:boolean }): string {
    return [
      "## Reusable procedural skills",
      `Owner skill library (absolute path): ${JSON.stringify(this.root)}. Do not confuse it with the working directory or create a second library.`,
      "Use the catalog to find relevant procedures before solving a task again. Read the full instructions before relying on a skill; names/descriptions are only discovery hints.",
      options.reader ? "Use load-skill to read current skill instructions. Reload after an edit; a prior hash is no longer current." : "The optional load-skill reader is disabled. Use available ordinary file/command tools to read an owner skill if permitted; do not enable mods or bypass reader-required tool prerequisites.",
      options.writer && options.writable ? [
        options.automatic===false ? "Automatic foreground learning is off. Only author skills when the owner explicitly requests it; reading and following skills remains available." : "During ordinary authorized work, autonomously create or improve a reusable skill when you discover a useful nontrivial procedure, fix a recurring failure, or verify a better approach. Do not wait for an explicit request to save a skill. Skip trivial/one-off work and avoid duplicates; improve a matching owner skill instead.",
        "Use existing ordinary file/command tools, not a save-skill tool. Inspect the catalog and existing file first; write only owner skills, never shadow or modify a package skill without authorization. Preserve unrelated content and respect owner instructions, access policy and available tools. Creating a skill grants no permissions.",
        `Save <library>/<lowercase-hyphen-name>/SKILL.md with matching folder/name, a nonempty body, and at most 32,000 characters. Frontmatter shape: ---\\nname: example-procedure\\ndescription: \"Use when ...\"\\n---\\n followed by concrete prerequisites, proven steps, verification and pitfalls. Description is at most 400 characters; use plain strings or JSON double-quoted strings, not arbitrary YAML. Put longer detail in adjacent references.`,
        "Capture transferable lessons, not task logs, credentials or incidental private facts. Read back the saved document, validate catalog discovery and load the current instructions when possible. Verify the actual procedure safely; never invent results. The catalog refreshes on the next decision and skills persist across sessions/restarts.",
        options.management ? "The optional skill-management guide is available for detailed authoring and maintenance instructions; read it when helpful." : "The optional skill-management guide is disabled; authoring through ordinary tools does not require enabling it.",
      ].join("\n") : "No available authoring tool or writable owner-library scope: do not claim a skill was saved, change permissions or enable mods. Continue the owner's task with the available capabilities.",
    ].join("\n");
  }
  async contained(path: string, root=this.root): Promise<void> {
    const base = await realpath(root), target = await realpath(path);
    const rel = relative(base, target);
    if (rel === ".." || rel.startsWith("..\\") || rel.startsWith("../") || isAbsolute(rel)) {
      throw new Error("Skill path resolves outside the skill library.");
    }
  }
  async registeredName(name:string):Promise<boolean>{
    for(const root of [this.root,...this.additionalRoots])try{await readFile(join(root,name,'SKILL.md'));return true;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    return false;
  }
  async load(name: string): Promise<Skill> {
    checkName(name);
    if(!this.visible(name))throw Object.assign(Error(`Skill not available: ${name}.`),{code:"ENOENT"});
    const found: {root:string;file:string}[]=[];
    for(const root of [this.root,...this.additionalRoots]){const file=join(root,name,"SKILL.md");try{await this.contained(file,root);await readFile(file);found.push({root,file});}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}}
    if(found.length>1)throw new Error(`Duplicate skill registration collision: ${name}.`);
    if(!found.length){const error=Object.assign(Error(`Skill not found: ${name}.`),{code:"ENOENT"});throw error;}
    const file=found[0].file;
    const content = await readFile(file, "utf8");
    try {
      const skill = parseSkill(content);
      if (skill.name !== name) throw new Error("Skill folder and frontmatter name disagree.");
      return skill;
    } catch (error) {
      throw new InvalidSkillDocument(file, found[0].root === this.root || found[0].root === this.additionalRoots[0], (error as Error).message);
    }
  }
  async catalog(): Promise<{ name: string; description: string }[]> {
    this.diagnostics = [];
    await mkdir(this.root, { recursive: true });
    const names:string[]=[];
    for(const root of [this.root,...this.additionalRoots])for(const entry of await readdir(root,{withFileTypes:true}))if(entry.isDirectory()&&entry.name!=="custom"&&validName.test(entry.name))names.push(entry.name);
    const entries = [...new Set(names)].sort();
    const catalog = [];
    for (const entry of entries) {
      try {
        const { name, description } = await this.load(entry);
        catalog.push({ name, description });
      } catch (error) {
        // Retired guides can leave owner notes/revisions in a support-only folder.
        if (error instanceof InvalidSkillDocument && error.owner) {
          this.diagnostics.push({ file: error.file, error: error.message });
        } else if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return catalog;
  }

}
