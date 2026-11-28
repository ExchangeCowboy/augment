import {modDataDirectory} from "../../../../app/mod-data.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, lstatSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { validateEvent, validateAgentId, type ChannelEvent, type EventKind } from "./events.ts";

export const BACKCHATTER_EXTENSION="urn:augment:backchatter:v1";
type Channels=Record<string,{members:string[]}>;
function canonical(e:ChannelEvent):string {return JSON.stringify(Object.fromEntries(Object.entries(e).sort(([a],[b])=>a.localeCompare(b))));}
/** Direct-origin replication only. Imported observations have no execution callback.
 * Relays cannot assert another origin; every member retrieves each origin directly. */
export class Backchatter {
 private db:DatabaseSync;
 private local:string;
 private channels:Channels;
 constructor(root:string,local:string,channels:Channels) {
  validateAgentId(local);this.local=local;this.channels=structuredClone(channels);
  const memory=modDataDirectory(root,"a2a");mkdirSync(memory,{recursive:true,mode:0o700});if(lstatSync(memory).isSymbolicLink())throw new Error("Invalid journal memory path");
  const file=join(memory,"backchatter.db");try{closeSync(openSync(file,"wx",0o600));}catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e;}
  if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw new Error("Invalid journal path");
  this.db=new DatabaseSync(file);
  try {this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,origin TEXT NOT NULL,sequence INTEGER NOT NULL,event TEXT NOT NULL,UNIQUE(origin,sequence)); CREATE TABLE IF NOT EXISTS sync(origin TEXT PRIMARY KEY,cursor INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'not contacted');");
   this.db.exec("CREATE TABLE IF NOT EXISTS transfers(origin TEXT PRIMARY KEY,cursor INTEGER NOT NULL DEFAULT 0);");
   if(!(this.db.prepare("PRAGMA table_info(sync)").all() as {name:string}[]).some(c=>c.name==="last_success"))this.db.exec("ALTER TABLE sync ADD COLUMN last_success TEXT;");
   this.db.prepare("INSERT OR IGNORE INTO metadata VALUES ('identity',?)").run(local);
   if((this.db.prepare("SELECT value FROM metadata WHERE key='identity'").get() as {value:string}).value!==local)throw new Error("Journal identity mismatch");
   this.db.prepare("INSERT INTO metadata VALUES ('channels',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(this.channels));
  }catch(e){this.db.close();throw e;}
 }
 close():void {this.db.close();}
 private transaction<T>(fn:()=>T):T {this.db.exec("BEGIN IMMEDIATE");try{const r=fn();this.db.exec("COMMIT");return r;}catch(e){this.db.exec("ROLLBACK");throw e;}}
 private member(channel:string,origin:string,recipient?:string):void {
  const c=this.channels[channel];if(!c||!c.members.includes(this.local)||!c.members.includes(origin)||recipient&&!c.members.includes(recipient))throw new Error("Unauthorized channel membership");
 }
 checkOrigin(e:ChannelEvent):void {
  // Admission must pass the same projection checks before committing work.
  this.member(e.channel_id,e.origin_agent_id,e.recipient_agent_id);
  if(e.origin_agent_id!==this.local&&e.origin_sequence>this.cursor(e.origin_agent_id)+10000)throw new Error("Origin gap exceeds bounded batch window");
  const payload=canonical(e),known=this.db.prepare("SELECT event FROM events WHERE id=? OR (origin=? AND sequence=?)").all(e.message_id,e.origin_agent_id,e.origin_sequence) as {event:string}[];
  if(known.length&&(known.length!==1||known[0].event!==payload))throw new Error("Journal identity reuse conflict");
 }
 private insert(e:ChannelEvent):void {
  this.checkOrigin(e);const payload=canonical(e);
  if(this.db.prepare("SELECT 1 FROM events WHERE id=?").get(e.message_id))return;
  this.db.prepare("INSERT INTO events VALUES (?,?,?,?)").run(e.message_id,e.origin_agent_id,e.origin_sequence,payload);
 }
 publish(input:{channel:string;recipient:string;conversation:string;kind:EventKind;text:string;responseRequired:boolean;taskId?:string;inReplyTo?:string;messageId?:string}):ChannelEvent {
  this.member(input.channel,this.local,input.recipient);
  return this.transaction(()=>{
   if(input.messageId){const known=this.db.prepare("SELECT event FROM events WHERE id=?").get(input.messageId) as {event:string}|undefined;if(known){const e=JSON.parse(known.event) as ChannelEvent;if(e.origin_agent_id!==this.local||e.channel_id!==input.channel||e.recipient_agent_id!==input.recipient||e.conversation_id!==input.conversation||e.kind!==input.kind||e.text!==input.text||e.response_required!==input.responseRequired||e.task_id!==input.taskId||e.in_reply_to!==input.inReplyTo)throw new Error("Journal message reuse conflict");return e;}}
   const next=(this.db.prepare("SELECT COALESCE(MAX(sequence),0)+1 AS n FROM events WHERE origin=?").get(this.local) as {n:number}).n;
   const e=validateEvent({version:1,channel_id:input.channel,message_id:input.messageId??randomUUID(),origin_agent_id:this.local,origin_sequence:next,sender_agent_id:this.local,recipient_agent_id:input.recipient,conversation_id:input.conversation,kind:input.kind,response_required:input.responseRequired,text:input.text,occurred_at:new Date().toISOString(),...(input.taskId?{task_id:input.taskId}:{}),...(input.inReplyTo?{in_reply_to:input.inReplyTo}:{})},{authenticatedPeerId:this.local,localAgentId:this.local,route:"observation"});
   this.insert(e);return e;
  });
 }
 importOrigin(origin:string,events:unknown[]):void {
  validateAgentId(origin);if(origin===this.local||!Array.isArray(events)||events.length>100)throw new Error("Invalid origin/batch");
  this.transaction(()=>{
   const cursor=this.cursor(origin);
   for(const input of events){const e=validateEvent(input,{authenticatedPeerId:origin,localAgentId:this.local,route:"observation"});this.member(e.channel_id,origin,e.recipient_agent_id);if(e.origin_sequence>cursor+10000)throw new Error("Origin gap exceeds bounded batch window");this.insert(e);}
   let next=cursor;while(this.db.prepare("SELECT 1 FROM events WHERE origin=? AND sequence=?").get(origin,next+1))next++;
   // Import/projection is not a network contact. Replaying retained observations
   // must not refresh successful-sync time or replace a disconnect observation.
   this.db.prepare("INSERT INTO sync(origin,cursor,status) VALUES (?,?,'observed') ON CONFLICT(origin) DO UPDATE SET cursor=excluded.cursor").run(origin,next);
  });
 }
 cursor(origin:string):number {return (this.db.prepare("SELECT cursor FROM sync WHERE origin=?").get(origin) as {cursor:number}|undefined)?.cursor??0;}
 gaps(origin:string):number[] {const cursor=this.cursor(origin);const max=(this.db.prepare("SELECT COALESCE(MAX(sequence),0) AS n FROM events WHERE origin=?").get(origin) as {n:number}).n;const missing:number[]=[];for(let n=cursor+1;n<max&&missing.length<1000;n++)if(!this.db.prepare("SELECT 1 FROM events WHERE origin=? AND sequence=?").get(origin,n))missing.push(n);return missing;}
 /** Only records authored locally, never somebody else's claimed origin. */
 exportOrigin(peer:string,channel:string,after:number,limit=100):ChannelEvent[] {
  this.member(channel,peer);if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Invalid sync range");
  return (this.db.prepare("SELECT event FROM events WHERE origin=? AND sequence>? ORDER BY sequence LIMIT ?").all(this.local,after,limit) as {event:string}[]).map(r=>JSON.parse(r.event)).filter(e=>e.channel_id===channel);
 }
 records():ChannelEvent[] {return (this.db.prepare("SELECT event FROM events ORDER BY origin,sequence").all() as {event:string}[]).map(r=>JSON.parse(r.event));}
 fetched(origin:string):number {return (this.db.prepare("SELECT cursor FROM transfers WHERE origin=?").get(origin) as {cursor:number}|undefined)?.cursor??0;}
 exportBatch(peer:string,after:number,limit=100):{events:ChannelEvent[];through:number} {
  validateAgentId(peer);if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Invalid sync range");
  const rows=this.db.prepare("SELECT event,sequence FROM events WHERE origin=? AND sequence>? ORDER BY sequence LIMIT ?").all(this.local,after,limit) as {event:string;sequence:number}[];
  const events:ChannelEvent[]=[];let bytes=0,through=after;
  for(const row of rows){const e=JSON.parse(row.event) as ChannelEvent;const permitted=this.channels[e.channel_id]?.members.includes(peer),size=permitted?Buffer.byteLength(row.event):0;if(bytes+size>200000)break;bytes+=size;through=row.sequence;if(permitted)events.push(e);}
  return {events,through};
 }
 importBatch(origin:string,batch:unknown):void {
  if(!batch||typeof batch!=="object")throw new Error("Invalid sync batch");
  const b=batch as {events:unknown[];through:number};
  if(Object.keys(b).some(k=>!["events","through"].includes(k))||!Array.isArray(b.events)||b.events.length>100||!Number.isSafeInteger(b.through)||b.through<this.fetched(origin)||b.through>this.fetched(origin)+10000)throw new Error("Invalid sync batch range");
  for(const input of b.events){const e=validateEvent(input,{authenticatedPeerId:origin,localAgentId:this.local,route:"observation"});if(e.origin_sequence>b.through)throw new Error("Sync event outside range");}
  this.importOrigin(origin,b.events);
  // A crash before this projection cursor update causes harmless import dedup.
  this.db.prepare("INSERT INTO transfers VALUES (?,?) ON CONFLICT(origin) DO UPDATE SET cursor=excluded.cursor").run(origin,b.through);
  this.db.prepare("UPDATE sync SET status='connected',last_success=? WHERE origin=?").run(new Date().toISOString(),origin);
 }
 disconnected(origin:string):void {validateAgentId(origin);this.db.prepare("INSERT INTO sync(origin,cursor,status) VALUES (?,0,'disconnected') ON CONFLICT(origin) DO UPDATE SET status='disconnected'").run(origin);}
}
