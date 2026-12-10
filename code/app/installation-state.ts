import { configText } from "./config-text.ts";
import {migrateIdentity} from './identity-migration.ts';
import { parse } from "smol-toml";
import { migrateCustomSkills } from "./custom-skills.ts";
import { cp, mkdir, readdir, lstat, readFile, writeFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import {modDataDirectory,skillLearningDatabase,retireStockPaths} from './mod-data.ts';

/** Defaults are code, never another root's bootstrapped login material. */
export function packageInputAllowed(path:string):boolean {
  return !/[\\/](?:node_modules|__pycache__|\.revisions|revisions|logs|temp|webui-auth|custom-api\.key|\.shipped-guides\.json)(?:[\\/]|$)/.test(path);
}

/** Copy belongings, not old engine code. Missing optional directories are normal. */
export async function preserveInstallation(installed:string,stage:string):Promise<void> {
  async function exists(path:string):Promise<boolean> {
    try { await lstat(path); return true; }
    catch(error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return false; throw error; }
  }
  if (!await exists(join(installed,"identity"))) return; // Explicit migration handles the older sibling-data layout.
  const stagedIdentity=join(stage,'identity/augment.md');
  async function identityBytes(root:string):Promise<Buffer|undefined>{
    const dir=join(root,'identity'),file=join(dir,'augment.md');
    if(await exists(dir)&&!(await lstat(dir)).isDirectory())throw Error('Unsafe identity directory; no migration performed.');
    if(!await exists(file))return undefined;
    if(!(await lstat(file)).isFile())throw Error('Unsafe identity file; no migration performed.');
    return readFile(file);
  }
  const incomingIdentity=await identityBytes(stage),originalIdentity=await identityBytes(installed);
  const refreshedIdentity=incomingIdentity&&originalIdentity?migrateIdentity(originalIdentity,incomingIdentity):undefined;
  if(await exists(join(stage,"mods","remember","mod.toml"))){for(const name of ['memory/memory.md','memory/today.db','memory/memory.db','memory/corememory.db','memory/memories.sqlite','memory/history'])if(await exists(join(installed,name)))throw Error('Legacy conversation memory detected; explicit owner-managed fresh installation required. Existing data unchanged.');}
  // Upgrade the known unedited onboarding default only. Any owner edit wins.
  const onboarding = join("skills", "personal-onboarding", "SKILL.md");
  let refreshedOnboarding: Buffer | undefined;
  const previousDefault = join(stage, "skills", "personal-onboarding", "previous-default.sha256");
  if (await exists(previousDefault) && await exists(join(stage, onboarding)) && await exists(join(installed, onboarding))) {
    const previousHash = (await readFile(previousDefault, "utf8")).trim();
    const installedHash = createHash("sha256").update(await readFile(join(installed, onboarding))).digest("hex");
    if (previousHash === installedHash) refreshedOnboarding = await readFile(join(stage, onboarding));
  }
  // Refresh only byte-exact pre-conversion stock guidance; owner edits win.
  const guideHashes:Record<string,string>=JSON.parse(await readFile(new URL("./skill-migration.json",import.meta.url),"utf8"));
  const refreshedGuides=new Map<string,Buffer>();
  for(const [name,hash] of Object.entries(guideHashes))if(await exists(join(installed,name))&&await exists(join(stage,name))&&createHash("sha256").update(await readFile(join(installed,name))).digest("hex")===hash)refreshedGuides.set(name,await readFile(join(stage,name)));
  for (const name of ["identity","memory","workspace","skills","private","data","backup","diagnostics","app/runtime","app/logs","config/webui-auth"]) {
    if (await exists(join(installed,name))) await cp(join(installed,name),join(stage,name),{recursive:true,force:true,verbatimSymlinks:true});
  }
  skillLearningDatabase(stage);
  const currentIdentity=await identityBytes(installed),copiedIdentity=await identityBytes(stage);
  if(originalIdentity ? !currentIdentity?.equals(originalIdentity)||!copiedIdentity?.equals(originalIdentity) : currentIdentity!==undefined)throw Error('Identity changed during preservation; retry without concurrent edits.');
  if(refreshedIdentity&&!refreshedIdentity.equals(originalIdentity!))await writeFile(stagedIdentity,refreshedIdentity);
  if (refreshedOnboarding) await writeFile(join(stage, onboarding), refreshedOnboarding);
  for(const [name,content]of refreshedGuides)await writeFile(join(stage,name),content);
  if (await exists(join(installed,"config"))) {
    await mkdir(join(stage,"config"),{recursive:true});
    for (const file of await readdir(join(installed,"config"))) if (file.endsWith(".toml")) await cp(join(installed,"config",file),join(stage,"config",file));
  }
  // A missing optional network file historically required authentication too.
  // Preserve that effective setting rather than inheriting the new-install default.
  if(!await exists(join(installed,'config/webui.toml'))){
    await mkdir(join(stage,'config'),{recursive:true});
    await writeFile(join(stage,'config/webui.toml'),'# Retain historical login requirement on update.\nrequire_password = true\n',{mode:0o600});
  }
  // Keep custom tool folders and generated tool-owned state; new shipped code wins
  // when it already occupies a path. This does not override a refreshed manifest.
  if (await exists(join(installed,"tools"))) await cp(join(installed,"tools"),join(stage,"tools"),{recursive:true,force:false,errorOnExist:false});
  // Preserve owner-added mod packages without replacing refreshed shipped paths.
  if(await exists(join(installed,"Mods"))&&await exists(join(installed,"mods")))throw Error('Both Mods/ and mods/ exist; no conflicting case merge performed.');
  const oldMods=await exists(join(installed,"Mods"))?'Mods':'mods';
  if (await exists(join(installed,oldMods))) await cp(join(installed,oldMods),join(stage,"mods"),{recursive:true,force:false,errorOnExist:false});
  if(await exists(join(stage,'mods/vault/mod.toml')))retireStockPaths(stage);
  for(const [name,legacy] of [['password-vault','private/password-vault'],['diagnostics','diagnostics'],['cortex','memory/cortex']])if(await exists(join(stage,legacy)))modDataDirectory(stage,name,legacy);
  for(const [name,files] of [['a2a',['a2a.db','backchatter.db']],['teach-agent',['teach.db']]] as const)if((await Promise.all(files.map(file=>exists(join(stage,'memory',file))))).some(Boolean))modDataDirectory(stage,name);
  if (await exists(join(stage,"mods","load-skill","mod.toml"))) {
    for (const tool of ["load_skill","save_skill"]) for (const file of ["tool.json",`${tool}.ts`]) await rm(join(stage,"tools",tool,file),{force:true});
  }
  const migration=JSON.parse(await readFile(new URL("./remaining-mods-migration.json",import.meta.url),"utf8")) as {tools:Record<string,string[]>;guides:Record<string,{mod:string;sha256:string}>;retiredApp:string[]};
  for(const [mod,paths]of Object.entries(migration.tools))if(mod==="onboarding"||await exists(join(stage,"mods",mod,"mod.toml")))for(const path of paths)await rm(join(stage,path),{force:true});
  if(await exists(join(stage,"mods","a2a","mod.toml")))for(const path of migration.retiredApp)await rm(join(stage,path),{force:true});
  for(const [path,guide]of Object.entries(migration.guides))if((guide.mod==="onboarding"||await exists(join(stage,"mods",guide.mod,"mod.toml")))&&await exists(join(stage,path))){
   const content=await readFile(join(stage,path));
   if(createHash("sha256").update(content).digest("hex")!==guide.sha256){if(!path.endsWith("/SKILL.md"))continue;const inert=join(stage,path.replace(/SKILL\.md$/,"SKILL.pre-mod.md"));if(await exists(inert)&&!(await readFile(inert)).equals(content))throw Error("Conflicting preserved guide; original installation unchanged.");await writeFile(inert,content);}
   await rm(join(stage,path),{force:true});
  }
  migrateCustomSkills(join(stage,"skills"),join(installed,".augment-shipped.json"));
  const main=join(stage,"config/augment.toml");if(await exists(main)){const before=await readFile(main,"utf8");await writeFile(main,configText(before,parse(before)));}
  // Cortex moved into mods/cortex. Retire only its known shipped executable
  // paths, not the whole folder: owner-added contents and config/data survive.
  if (await exists(join(stage,"mods","cortex","mod.toml"))) {
    for (const file of ["tool.json","cortex.ts","store.ts"]) await rm(join(stage,"tools","cortex",file),{force:true});
  }
  if (await exists(join(stage,"mods","dream","mod.toml"))) {
    // Keep pending SQLite plans and tools/dream/revisions; retire only old code.
    for (const file of ["tool.json","dream.ts","runtime.ts","dream.md","dream-harness.md","schedule-dream.ps1"]) await rm(join(stage,"tools","dream",file),{force:true});
  }
  if (await exists(join(stage,"mods","web","mod.toml"))) {
    for (const [tool,files] of Object.entries({web_read:["tool.json","web_read.ts","web-read.ts"],web_search:["tool.json","web_search.ts","web-search.ts"]})) {
      for (const file of files) await rm(join(stage,"tools",tool,file),{force:true});
    }
    // A legacy guide would collide with the package skill, or remain available
    // after Web is disabled. Preserve owner edits as an inert adjacent document.
    const guide=join(stage,"skills","web-research","SKILL.md");
    if (await exists(guide)) {
      const content=await readFile(guide), shipped=await readFile(join(stage,"mods","web","skills","web-research","SKILL.md"));
      if (!content.equals(shipped)) {
        const kept=join(stage,"skills","web-research","SKILL.pre-web-mod.md");
        if (await exists(kept) && !(await readFile(kept)).equals(content)) throw Error("Conflicting preserved web-research guide; original installation was not changed.");
        await writeFile(kept,content);
      }
      await rm(guide);
    }
  }
  const finalIdentity=await identityBytes(installed);
  if(originalIdentity ? !finalIdentity?.equals(originalIdentity) : finalIdentity!==undefined)throw Error('Identity changed during preservation; retry without concurrent edits.');
}
