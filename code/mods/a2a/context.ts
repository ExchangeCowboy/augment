import {Tools} from "../../app/tools.ts";
import {Skills} from "../../app/skills.ts";
import {readFileSync} from "node:fs";
import {parse} from "../../app/dependencies/toml.ts";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
export function runtimeTools(data:string,product=fileURLToPath(new URL("../../",import.meta.url))):Tools{
 let settings={};try{settings=(parse(readFileSync(join(data,"config/augment.toml"),"utf8")).tools??{}) as Record<string,boolean>;}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
 return new Tools({skills:new Skills(join(data,"skills"),join(data,"skills/.revisions")),cwd:join(data,"workspace"),settings,toolRoot:join(product,"tools"),mods:new ModRegistry(join(product,"mods"),join(data,"config"))});
}
import {ModRegistry} from "../../app/mods.ts";
