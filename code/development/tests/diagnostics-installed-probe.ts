import assert from "node:assert/strict";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [product,data]=process.argv.slice(2);if(!product||!data)throw Error("product and data roots required");
const load=(path:string)=>import(pathToFileURL(join(product,path)).href);
const {Agent}=await load("app/agent.ts"),{Skills}=await load("app/skills.ts"),{Tools}=await load("app/tools.ts"),{ModRegistry}=await load("app/mods.ts");
const root=join(data,"installed-probe-tools"),tool=join(root,"capture");await mkdir(tool,{recursive:true});
await writeFile(join(tool,"tool.json"),JSON.stringify({name:"capture",usageSkill:"capture-use",description:"fixture",parameters:{type:"object",properties:{value:{type:"string"}},required:["value"],additionalProperties:false},entry:"capture.ts",defaults:{enabled:true}}));
await writeFile(join(tool,"capture.ts"),'export async function execute(){return {ok:true,data:{accepted:true}}}');
const mods=new ModRegistry(join(product,"mods"),join(data,"config"));const tools=new Tools({skills:new Skills(join(data,"skills"),join(data,"skills",".revisions")),cwd:join(data,"workspace"),toolRoot:root,mods});await tools.lifecycle("launch");
await mkdir(join(data,'skills/capture-use'),{recursive:true});await writeFile(join(data,'skills/capture-use/SKILL.md'),'---\nname: capture-use\ndescription: Use when capturing fixture input\n---\nReturn bounded fixture evidence.\n');
let call=0;const agent=new Agent({tools,personality:"fixture",provider:{async next(){if(call++===0)return {kind:'tool',tool:'load-skill',arguments:{name:'capture-use'}};return call===3?{kind:"reply",message:"INSTALLED-PRIVATE-SENTINEL-reply"}:{kind:"tool",tool:"capture",arguments:{value:"INSTALLED-PRIVATE-SENTINEL-argument"}};}}});assert.equal(await agent.run("INSTALLED-PRIVATE-SENTINEL-prompt"),"INSTALLED-PRIVATE-SENTINEL-reply");
const directory=join(data,"data/diagnostics","runs"),events=[] as Record<string,unknown>[];for(const name of await readdir(directory))if(name.endsWith(".jsonl"))for(const line of (await readFile(join(directory,name),"utf8")).split("\n").filter(Boolean))events.push(JSON.parse(line));
const text=JSON.stringify(events);assert.doesNotMatch(text,/INSTALLED-PRIVATE-SENTINEL/);for(const type of ["turn_started","context_assembled","provider_call_started","tool_dispatch_started","tool_dispatch_completed","turn_completed"])assert.match(text,new RegExp(type));
assert.ok(events.some(e=>e.type==='tool_dispatch_completed'&&e.toolName==='capture'));(await tools.diagnostics() as {close?:()=>void}|undefined)?.close?.();
console.log(JSON.stringify({ok:true,events:events.length,types:[...new Set(events.map(event=>event.type))].sort(),logs:await readdir(directory)},null,2));
