import { commitConfiguration } from "./config-transaction.ts";
import { migrateCustomSkills } from "./custom-skills.ts";
import { configText } from "./config-text.ts";
import { parse } from "smol-toml";
import { readFile, writeFile } from "node:fs/promises";
import { cp, mkdir, readdir, copyFile, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve, join } from "node:path";

/** One selected installation root; shell cwd never selects personal state. */
export async function dataDirectory(productRoot: string, override = process.env.AUGMENT_DATA_DIR): Promise<string> {
  if (override !== undefined && !override.trim()) throw new Error("AUGMENT_DATA_DIR must not be empty.");
  return resolve(override ?? productRoot);
}

/** Create missing defaults only. Never reset identity, memories or workspace. */
export async function initializeData(productRoot: string, root: string): Promise<void> {
  // Absence used to mean login required. Do not turn an existing installation
  // into a no-login one merely because its optional network file is missing.
  const existing=await Promise.all(['config/augment.toml','config/webui-auth','.augment-installation.json'].map(async name=>{
    try{await lstat(join(root,name));return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
  }));
  for (const name of ["app/logs","app/temp","identity","config","skills","workspace"]) {
    const target=join(root,name);
    await mkdir(target,{recursive:true});
    if ((await lstat(target)).isSymbolicLink()) throw new Error(`Installation directory must not be a symlink: ${name}.`);
  }
  if(existing.some(Boolean)&&resolve(productRoot)!==resolve(root)){
    await writeFile(join(root,'config/webui.toml'),'# Retain historical login requirement on update.\nrequire_password = true\n',{flag:'wx',mode:0o600}).catch(error=>{if(error.code!=='EEXIST')throw error;});
  }
  for (const folder of ["identity","config"]) {
    let files;
    try { files=await readdir(join(productRoot,folder),{withFileTypes:true}); }
    catch(error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") continue; throw error; }
    for (const file of files) {
      if (!file.isFile() || (folder==="config" && !file.name.endsWith(".toml"))) continue;
      const source=join(productRoot,folder,file.name),target=join(root,folder,file.name);
      if (resolve(source)===resolve(target)) continue;
      await copyFile(source,target,constants.COPYFILE_EXCL).catch(error=>{if(error.code!=="EEXIST")throw error;});
    }
  }
  if (resolve(productRoot)!==resolve(root)) {
    await cp(join(productRoot,"skills"),join(root,"skills"),{recursive:true,force:false,errorOnExist:false,filter:path=>!path.includes(".revisions")}).catch(error=>{if(error.code!=="ENOENT")throw error;});
  }
  migrateCustomSkills(join(root,"skills"));
  const file=join(root,"config/augment.toml"),before=await readFile(file,"utf8");
  const updated=configText(before,parse(before));
  if(updated!==before)await commitConfiguration([{path:file,before,content:updated}],join(root,"config"));
}

export function configureTemporaryDirectory(root:string):void {
  process.env.TMPDIR=join(root,"app","temp"); process.env.TEMP=process.env.TMPDIR; process.env.TMP=process.env.TMPDIR;
}
