import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { configText } from "../../../../app/config-text.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {selectActionFields} from '../../../../app/action-fields.ts';
import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { createRequire } from "node:module";
// Dependencies live under app/node_modules in the installed layout, not Mods.
const {parse,stringify}=createRequire(new URL("../../../../app/package.json",import.meta.url))("smol-toml") as typeof import("smol-toml");
import { userTimezone, validZip, validZone, type UserTimezone } from "../../../../app/user-timezone.ts";
import { canonical, inside } from "../../../../app/access.ts";
import { commitConfiguration } from "../../../../app/config-transaction.ts";

type LocalTime = { local:string; timezone:string };
type UserZone = { zip:string; timezone:string };
function localTime(now:Date, timezone:string):LocalTime {const parts=new Intl.DateTimeFormat("en-CA",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZoneName:"longOffset"}).formatToParts(now);const get=(type:string)=>parts.find(p=>p.type===type)!.value;return {local:`${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")} ${get("timeZoneName")}`,timezone};}
export function sampleTime(now=new Date(), machineZone=Intl.DateTimeFormat().resolvedOptions().timeZone, userZone?:string) {return {sampled_epoch_ms:now.getTime(),machine:localTime(now,machineZone),user:userZone?localTime(now,userZone):undefined};}
function markers(name:string) { return {start:`<!-- augment:${name}:start -->`,end:`<!-- augment:${name}:end -->`}; }
function block(content:string,name:string):{start:number;end:number}|undefined {const m=markers(name),start=content.indexOf(m.start),end=content.indexOf(m.end);if(start<0 && end<0) return undefined;if(start<0 || end<start || content.indexOf(m.start,start+m.start.length)>=0 || content.indexOf(m.end,end+m.end.length)>=0) throw new Error(`Malformed or duplicate ${name} block; preserve the file and repair its markers before retrying.`);return {start,end:end+m.end.length};}
function replaceBlock(content:string,name:string,body:string):string {const m=markers(name), span=block(content,name), newline=content.includes("\r\n")?"\r\n":"\n";const replacement=[m.start,...body.split("\n"),m.end].join(newline);return span?content.slice(0,span.start)+replacement+content.slice(span.end):content+newline+newline+replacement;}
async function replaceFile(file:string,before:string,content:string):Promise<void> {const temp=`${file}.${randomUUID()}.tmp`;try {await writeFile(temp,content,{flag:"wx",mode:0o600});if(await readFile(file,"utf8")!==before) throw new Error("File changed during clock update; retry without overwriting the newer edit.");await rename(temp,file);} finally { await unlink(temp).catch(error=>{if(error.code!=="ENOENT")throw error;}); }}
function readUserZone(content:string):UserZone|undefined {const span=block(content,"user-timezone"); if(!span)return undefined;const text=content.slice(span.start,span.end),zip=/^ZIP: (\d{5})\r?$/m.exec(text)?.[1],timezone=/^Timezone: (\S+)\r?$/m.exec(text)?.[1];if(!zip || !timezone || !/^Confirmed by user: yes\r?$/m.test(text)) throw new Error("Invalid confirmed user timezone block; ask the user to clarify.");return {zip:validZip(zip),timezone:validZone(timezone)};}
/** Only Clock's validated table is writable, not arbitrary config keys or paths.
 * Explicit grants/exclusions and symlink protection still apply. General config
 * tools and shells remain read-only at levels 2/3. */
function zoneDestination(tools:Tools){
 const file=join(tools.root,"config","augment.toml"),policy=tools.access();
 policy.check(file);
 if(canonical(file)!==file||policy.paths(policy.settings.exclude).some(p=>inside(p,file)||inside(file,p)))throw Error("Clock settings target is aliased or explicitly excluded; nothing saved.");
 return file;
}
async function saveZone(tools:Tools,zone:UserTimezone,legacy?:{before:string;content:string}){
 const file=zoneDestination(tools),before=await readFile(file,"utf8"),document=parse(before);
 document.user_timezone=userTimezone(zone)!;
 await commitConfiguration([{path:file,before,content:configText(before,document)},...(legacy?[{path:tools.userFile,...legacy}]:[])],join(tools.root,"config"));
}
async function configuredZone(tools:Tools):Promise<UserZone|undefined>{
 const file=join(tools.root,"config","augment.toml"),document=parse(await readFile(file,"utf8"));
 const configured=userTimezone(document.user_timezone);
 const before=await readFile(tools.userFile,"utf8"),old=readUserZone(before);
 if(!old)return configured;
 if(configured&&(configured.zip!==old.zip||configured.timezone!==old.timezone))throw Error("Confirmed timezone settings conflict with the old profile block; ask the owner to resolve them. Nothing overwritten.");
 // One-time relocation of the exact old confirmed profile block.
 tools.checkAccess(tools.userFile,true);
 const span=block(before,"user-timezone")!;
 await saveZone(tools,{...old,confirmed:true},{before,content:before.slice(0,span.start)+before.slice(span.end)});
 return configured??old;
}
async function refresh(tools:Tools) {const user=await configuredZone(tools);const sample=sampleTime(new Date(),undefined,user?.timezone);const file=join(tools.root,"identity","augment.md"),before=await readFile(file,"utf8");const body=["## Sampled time (not a ticking clock)",`Machine local time: ${sample.machine.local} [${sample.machine.timezone}]`,...(sample.user?[`User local time: ${sample.user.local} [${sample.user.timezone}] (user-confirmed timezone)`]:["User timezone: not confirmed; do not infer it from the machine timezone."]),"This is a snapshot taken at launch, clock execution, or configured /new refresh. Call clock for a fresh reading."];await replaceFile(file,before,replaceBlock(before,"clock",body.join("\n")));return sample;}
export async function execute(tools:Tools,args:Arguments):Promise<ToolResult> {args=selectActionFields('clock',args);const action=args.action??"sample";const permitted=action==="sample"?["action"]:action==="resolve_zip"?["action","zip"]:action==="save_user_timezone"?["action","zip","timezone","confirmed"]:[];if(!permitted.length || Object.keys(args).some(k=>!permitted.includes(k))) throw new Error("Expected clock action sample, resolve_zip, or save_user_timezone with only its documented arguments.");let result:unknown;if(action==="resolve_zip") {const zip=validZip(args.zip);const { zipTimezone }=await import("./zip-timezone.ts");const proposal=zipTimezone(zip);result={zip,candidates:proposal?[validZone(proposal)]:[],requires_confirmation:true,source:"Offline zipcode-to-timezone 0.0.9 (historical ZIP database)",note:"A ZIP proposal is not proof of the user's timezone. ZIPs may cross boundaries and the data may be stale. Ask the user to confirm or correct the IANA zone; unresolved codes require clarification. No ZIP is sent over the network."};} else if(action==="save_user_timezone") {const zone=userTimezone({zip:args.zip,timezone:args.timezone,confirmed:args.confirmed})!;const before=await readFile(tools.userFile,"utf8"),old=readUserZone(before),span=old?block(before,"user-timezone"):undefined;if(span)tools.checkAccess(tools.userFile,true);await saveZone(tools,zone,span?{before,content:before.slice(0,span.start)+before.slice(span.end)}:undefined);result={saved:true,...zone};}const sample=await refresh(tools);return {ok:true,data:action==="sample"?sample:result};}
