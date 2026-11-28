import {modDataDirectory} from "../../app/mod-data.ts";
import { DatabaseSync } from "node:sqlite";
import { existsSync, lstatSync, statSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { parse } from "../../app/dependencies/toml.ts";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ChannelEvent } from "./tools/a2a/events.ts";
import {loadA2AConfig} from "./tools/a2a/config.ts";

type Options={limit:number;channel?:string;peer?:string};
export function viewerSettings(root:string):Options&{follow:boolean} {
 const directory=join(root,"config");mkdirSync(directory,{recursive:true});
 if(lstatSync(directory).isSymbolicLink())throw new Error("Invalid viewer configuration path");
 const path=join(directory,"backchatter.toml");
 try{writeFileSync(path,'# Read-only local viewer. Machine-local timestamps.\nfollow = false\nrecent_limit = 50\n',{flag:"wx",mode:0o600});}catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
 if(lstatSync(path).isSymbolicLink()||!lstatSync(path).isFile())throw new Error("Invalid viewer configuration path");
 const config=parse(readFileSync(path,"utf8"));
 if(Object.keys(config).some(k=>!["follow","recent_limit","channel","peer"].includes(k)))throw new Error("Unknown viewer setting");
 const limit=config.recent_limit??50,follow=config.follow??false;
 if(typeof follow!=="boolean"||typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw new Error("Invalid viewer setting");
 for(const key of ["channel","peer"])if(config[key]!==undefined&&(typeof config[key]!=="string"||!String(config[key]).match(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)))throw new Error("Invalid viewer filter");
 return {limit,follow,...(config.channel?{channel:config.channel as string}:{}),...(config.peer?{peer:config.peer as string}:{})};
}
function escape(text:unknown):string {return String(text??"").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,c=>`\\u${c.codePointAt(0)!.toString(16).padStart(4,"0")}`);}
export function renderEvent(e:ChannelEvent,zone=Intl.DateTimeFormat().resolvedOptions().timeZone):string {
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZoneName:"longOffset"}).formatToParts(new Date(e.occurred_at));const get=(type:string)=>parts.find(part=>part.type===type)!.value;
 const time=`${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")} ${get("timeZoneName")} ${zone}`;
 return `${time} | ${escape(e.origin_agent_id)} #${e.origin_sequence} | ${escape(e.kind)} | ${escape(e.channel_id)} ${escape(e.task_id??e.conversation_id)} | ${escape(e.text)}`;
}
/** readOnly SQLite, no initialization, networking, provider, owner files or stdin. */
export function journalView(root:string,options:Options):string {
 if(!Number.isSafeInteger(options.limit)||options.limit<1||options.limit>1000)throw new Error("Recent limit must be 1–1000");
 const config=existsSync(join(root,"config","a2a.toml"))?loadA2AConfig(root):undefined;
 const origins=(local:string,channels:Record<string,{members:string[]}>)=>[...new Set(Object.entries(channels).filter(([id,c])=>(!options.channel||id===options.channel)&&c.members.includes(local)).flatMap(([,c])=>c.members))].filter(id=>id!==local&&(!options.peer||id===options.peer)).sort();
 const path=join(modDataDirectory(root,"a2a"),"backchatter.db");if(!existsSync(path))return ["No local Backchatter journal. Start the explicitly commissioned service first.",...(config?origins(config.agent_id,config.channels).map(id=>`${escape(id)}: connectivity unknown; not contacted; last successful sync unknown`):[])].join("\n");
 if(lstatSync(modDataDirectory(root,"a2a")).isSymbolicLink()||lstatSync(path).isSymbolicLink()||!lstatSync(path).isFile())throw new Error("Invalid journal path");
 const db=new DatabaseSync(path,{readOnly:true});
 try {
  db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1000;");
  const rows=db.prepare("SELECT event FROM events ORDER BY json_extract(event,'$.occurred_at') DESC,origin DESC,sequence DESC LIMIT ?").all(10000) as {event:string}[];
  const events=rows.map(r=>JSON.parse(r.event) as ChannelEvent).filter(e=>(!options.channel||e.channel_id===options.channel)&&(!options.peer||e.origin_agent_id===options.peer||e.recipient_agent_id===options.peer)).slice(0,options.limit).reverse();
  const hasTime=(db.prepare("PRAGMA table_info(sync)").all() as {name:string}[]).some(c=>c.name==="last_success");
  const sync=db.prepare(`SELECT origin,cursor,status,${hasTime?"last_success":"NULL AS last_success"} FROM sync ORDER BY origin`).all() as {origin:string;cursor:number;status:string;last_success:string|null}[];
  const meta=(key:string)=>(db.prepare("SELECT value FROM metadata WHERE key=?").get(key) as {value:string}|undefined)?.value;
  const channels=config?.channels??JSON.parse(meta("channels")??"null") as Record<string,{members:string[]}>|null;
  const local=config?.agent_id??meta("identity")??"";
  const members=channels?origins(local,channels):sync.map(s=>s.origin).filter(id=>!options.peer||id===options.peer);
  const status=members.map(origin=>{const s=sync.find(s=>s.origin===origin),cursor=s?.cursor??0;const max=(db.prepare("SELECT COALESCE(MAX(sequence),0) AS n FROM events WHERE origin=?").get(origin) as {n:number}).n;return `${escape(origin)}: connectivity unknown (offline viewer); ${s?`last observed ${escape(s.status)}`:"not contacted"}; last successful sync ${escape(s?.last_success??"unknown")}; contiguous #${cursor}${max>cursor?`; GAP or unshared records through #${max}`:""}`;});
  return [`Backchatter — read-only local copy; ${statSync(path).size} bytes. No global ordering guarantee. Stored contact observations are not live connectivity.`,...status,...events.map(e=>renderEvent(e)),...(!events.length?["No matching channel records."]:[])].join("\n");
 }finally{db.close();}
}
export async function backchatterView(root:string,options:Options&{follow?:boolean},signal?:AbortSignal):Promise<void> {
 let previous="";
 do {
  const text=journalView(root,options);if(text!==previous){console.log(text);previous=text;}
  if(!options.follow||signal?.aborted)return;
  try {await delay(500,undefined,{signal});}catch{return;}
 }while(!signal?.aborted);
}
