import { cp, mkdir, readdir, lstat, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

/** Defaults are code, never another root's bootstrapped login material. */
export function packageInputAllowed(path:string):boolean {
  return !/[\\/](?:node_modules|__pycache__|\.revisions|revisions|logs|temp|webui-auth)(?:[\\/]|$)/.test(path);
}

/** Copy belongings, not old engine code. Missing optional directories are normal. */
export async function preserveInstallation(installed:string,stage:string):Promise<void> {
  async function exists(path:string):Promise<boolean> {
    try { await lstat(path); return true; }
    catch(error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return false; throw error; }
  }
  if (!await exists(join(installed,"identity"))) return; // Explicit migration handles the older sibling-data layout.
  // Upgrade the known unedited onboarding default only. Any owner edit wins.
  const onboarding = join("skills", "personal-onboarding", "SKILL.md");
  let refreshedOnboarding: Buffer | undefined;
  const previousDefault = join(stage, "skills", "personal-onboarding", "previous-default.sha256");
  if (await exists(previousDefault) && await exists(join(stage, onboarding)) && await exists(join(installed, onboarding))) {
    const previousHash = (await readFile(previousDefault, "utf8")).trim();
    const installedHash = createHash("sha256").update(await readFile(join(installed, onboarding))).digest("hex");
    if (previousHash === installedHash) refreshedOnboarding = await readFile(join(stage, onboarding));
  }
  for (const name of ["identity","memory","workspace","skills","app/runtime","app/logs","config/webui-auth"]) {
    if (await exists(join(installed,name))) await cp(join(installed,name),join(stage,name),{recursive:true,force:true});
  }
  if (refreshedOnboarding) await writeFile(join(stage, onboarding), refreshedOnboarding);
  if (await exists(join(installed,"config"))) {
    await mkdir(join(stage,"config"),{recursive:true});
    for (const file of await readdir(join(installed,"config"))) if (file.endsWith(".toml")) await cp(join(installed,"config",file),join(stage,"config",file));
  }
  // Keep custom tool folders and generated tool-owned state; new shipped code wins
  // when it already occupies a path. This does not override a refreshed manifest.
  if (await exists(join(installed,"tools"))) await cp(join(installed,"tools"),join(stage,"tools"),{recursive:true,force:false,errorOnExist:false});
  // Preserve owner-added mod packages without replacing refreshed shipped paths.
  if (await exists(join(installed,"Mods"))) await cp(join(installed,"Mods"),join(stage,"Mods"),{recursive:true,force:false,errorOnExist:false});
}
