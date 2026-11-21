import { cp, mkdir, readFile, rename, writeFile, readdir, access, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { runProcess } from "../app/process.ts";
import { preserveInstallation, packageInputAllowed } from "../app/installation-state.ts";

const source=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const workspace=resolve(source,"..");
const work=join(workspace,"testing","work");
await mkdir(work,{recursive:true});
const id=randomUUID(), stage=join(work,`install-${id}`), target=join(workspace,"augment");
await mkdir(stage);
for (const name of ["app","tools","Mods","config","identity","skills"]) {
  await cp(join(source,name),join(stage,name),{recursive:true,filter:packageInputAllowed});
}
await mkdir(join(stage,"memory"),{recursive:true});
await cp(join(source,"memory","memory.md"),join(stage,"memory","memory.md"));
for (const folder of ["memory/history","memory/cortex","memory/legacy","app/logs","app/temp","workspace"]) await mkdir(join(stage,folder),{recursive:true});
const manifest=JSON.parse(await readFile(join(source,"package.json"),"utf8"));
manifest.scripts={start:"node cli.ts"};
await writeFile(join(stage,"app","package.json"),JSON.stringify(manifest,null,2)+"\n");
await cp(join(source,"package-lock.json"),join(stage,"app","package-lock.json"));
for (const name of ["LICENSE","RELEASE_NOTES.md"]) await cp(join(workspace,name),join(stage,"app",name));
await cp(join(source,"INSTALLATION.md"),join(stage,"app","INSTALLATION.md"));
for (const name of ["augment.cmd","start.ps1","install.cmd","install.ps1","install-command.ps1","install.sh"]) await cp(join(source,name),join(stage,"app",name));
const lock=JSON.parse(await readFile(join(source,"package-lock.json"),"utf8"));
for (const [path,entry] of Object.entries(lock.packages) as [string,{dev?:boolean;optional?:boolean}][]) {
  if (path.startsWith("node_modules/") && !entry.dev) {
    // npm records all native platform variants, but installs only this host's.
    try { await access(join(source,path)); }
    catch(error) { if(entry.optional && (error as NodeJS.ErrnoException).code==='ENOENT')continue;throw error; }
    await cp(join(source,path),join(stage,"app",path),{recursive:true});
  }
}
await preserveInstallation(target,stage);
// The shipped clock moved into Mods/clock. Do not resurrect the obsolete generated tool path.
await rm(join(stage,"tools","clock"),{recursive:true,force:true});
const check=await runProcess(process.execPath,[join(stage,"app","cli.ts"),"--help"],{cwd:stage});
if(check.exitCode!==0)throw new Error(`Packaged startup failed: ${check.stderr}`);
const previous=join(work,`previous-augment-${id}`); let moved=false;
try { await rename(target,previous); moved=true; } catch(error) {if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
try {await rename(stage,target);} catch(error){if(moved)await rename(previous,target);throw error;}
console.log(`Installed Augment: ${target}\nBelongings: inside ${target}${moved ? `\nPrevious code package: ${previous}` : ""}`);
