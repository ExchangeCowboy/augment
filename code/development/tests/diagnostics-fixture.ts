import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Skills } from "../../app/skills.ts";
import { Tools } from "../../app/tools.ts";
import { ModRegistry } from "../../app/mods.ts";

const [data,mode="exit"]=process.argv.slice(2);if(!data)throw Error("data root required");
for(const path of ["config","skills/.revisions","workspace","identity"])await mkdir(join(data,path),{recursive:true});
await writeFile(join(data,"config","mods.toml"),'[mods]\ndiagnostics = true\n',{mode:0o600});
const product=resolve(import.meta.dirname,"../..");
const mods=new ModRegistry(join(product,"mods"),join(data,"config"));
const tools=new Tools({skills:new Skills(join(data,"skills"),join(data,"skills",".revisions")),cwd:join(data,"workspace"),mods});
await tools.lifecycle("launch");const recorder=await tools.diagnostics();
recorder?.emit({type:"turn_started",sessionId:"fixture-session",turnId:"fixture-turn"});
process.stdout.write("READY\n");
if(mode==="wait")await new Promise<void>(resolve=>{const timer=setInterval(()=>{},1000);const stop=()=>{clearInterval(timer);resolve();};process.once("SIGTERM",stop);process.once("SIGINT",stop);});

