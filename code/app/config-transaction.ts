import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

type Change={path:string;before:string|null;content:string};
async function current(path:string):Promise<string|null> {
  try { return await readFile(path,"utf8"); }
  catch(error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return null; throw error; }
}

/** Stage the whole set and recover handled I/O failures. Not a crash-proof filesystem transaction. */
export async function commitConfiguration(changes:Change[],temporaryDirectory:string,move:typeof rename=rename):Promise<void> {
  if (new Set(changes.map(change=>change.path)).size!==changes.length) throw new Error("Duplicate configuration target.");
  await mkdir(temporaryDirectory,{recursive:true});
  const staged: {change:Change;file:string}[]=[],committed:Change[]=[];
  try {
    for (const change of changes) {
      if (await current(change.path)!==change.before) throw new Error("Configuration changed during setup; nothing was overwritten.");
      const file=join(temporaryDirectory,`config-${randomUUID()}.pending`);
      await writeFile(file,change.content,{flag:"wx",mode:0o600});
      staged.push({change,file});
    }
    for (const {change} of staged) if(await current(change.path)!==change.before) throw new Error("Configuration changed during setup; nothing was overwritten.");
    for (const {change,file} of staged) {
      if(await current(change.path)!==change.before) throw new Error("Configuration changed during setup; save stopped.");
      await move(file,change.path); committed.push(change);
    }
  } catch(error) {
    const failures:string[]=[];
    for (const change of committed.reverse()) {
      try {
        if(await current(change.path)!==change.content) throw new Error("newer edit preserved");
        if(change.before===null) await rm(change.path);
        else {
          const restore=join(temporaryDirectory,`config-${randomUUID()}.restore`);
          try { await writeFile(restore,change.before,{flag:"wx",mode:0o600}); await move(restore,change.path); }
          finally { await rm(restore,{force:true}); }
        }
      } catch { failures.push(change.path); }
    }
    if(failures.length) throw new Error(`Configuration save failed; some files could not be restored: ${failures.join(", ")}. ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  } finally { for(const {file} of staged) await rm(file,{force:true}); }
}
