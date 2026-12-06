import type { Entry } from '../types.ts';
import { createHash } from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync} from 'node:fs';
export type Activity={id:string;name:string;input:string;output:string;status:'requested'|'completed'|'failed'};
// Curated evidence, not arbitrary tool argument/config dumps. Render only as text.
const inputs=new Set(['action','command','cwd','path','file','file_path','paths','query','queries','pattern','url','urls','name','goal','offset','limit','start_line','start_column']);
const outputs=new Set(['stdout','stderr','output','content','text','error','message','path','file','files','file_path','operation','title','url','results','matches','excerpt','snippet','start_line','end_line','data','exit_code','exitCode','ok']);
function clean(text:string):string {
 return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,'[redacted private key]')
  .replace(/(["']?(?:authorization|password|passwd|token|api[_-]?key|secret|cookie)["']?\s*[:=]\s*)(["'])([\s\S]*?)\2/gi,'$1[redacted]')
  .replace(/(--?(?:password|passwd|token|api[_-]?key|secret)\s+)(?:"[^"]*"|'[^']*'|\S+)/gi,'$1[redacted]')
  .replace(/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/gi,'$1[redacted]')
  .replace(/(["']?(?:authorization|password|passwd|token|api[_-]?key|secret|cookie)["']?\s*[:=]\s*["']?(?:(?:bearer|basic)\s+)?)[^\s"'&,;}]+/gi,'$1[redacted]')
  .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi,'$1[redacted]@')
  .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{15,})/g,'[redacted]');
}
function preview(value:unknown,allowed:Set<string>):string {
 let budget=3000;
 const visit=(v:unknown,depth:number):string=>{
  if(budget<=0||depth>4)return '[truncated]';
  if(typeof v==='string'){const text=clean(v.slice(0,6000));const out=text.slice(0,Math.min(1000,budget));budget-=out.length;return out+(text.length>out.length?'… [truncated]':'');}
  if(v===null||typeof v!=='object')return String(v).slice(0,80);
  if(Array.isArray(v))return v.slice(0,12).map(x=>visit(x,depth+1)).join('\n');
  return Object.entries(v).filter(([key,x])=>allowed.has(key)&&x!==undefined).slice(0,16).map(([k,x])=>`${k}: ${visit(x,depth+1)}`).join('\n');
 };
 return visit(value,0).slice(0,3200);
}
/** Reconstructed from native persisted tool decisions/results: survives reload/restart. */
export function projectActivity(history:readonly Entry[]):Activity[]{
 const rows:Activity[]=[];
 const occurrences=new Map<string,number>();
 const identity=(content:string)=>{const hash=createHash('sha256').update(content).digest('hex').slice(0,24),n=occurrences.get(hash)??0;occurrences.set(hash,n+1);return hash+'-'+n;};
 for(const entry of history){
  if(entry.role==='user')continue;
  let value;try{value=JSON.parse(entry.content);}catch{continue;}
  if(!value||typeof value!=='object')continue;
  if(entry.role==='assistant'&&value.kind==='tool'&&typeof value.tool==='string'){
   let args=value.arguments;
   if(/vault|credential|login|private/i.test(value.tool))args={action:args?.action};
   // File edits show operation/path markers, never source bodies or replacements.
   if(value.tool==='edit-file'&&typeof args?.patch==='string')args={paths:args.patch.split('\n').filter((line:string)=>/^\*\*\* (?:Add|Update|Delete) File: /.test(line)).slice(0,12)};
   rows.push({id:identity(entry.content),name:clean(value.tool).slice(0,100),input:preview(args,inputs),output:'',status:'requested'});
  }
  else if(entry.role==='tool'&&typeof value.name==='string'){
   let row=rows.at(-1);if(!row||row.name!==value.name||row.status!=='requested'){row={id:identity(entry.content),name:clean(value.name).slice(0,100),input:'',output:'',status:'requested'};rows.push(row);}
   row.output=/vault|credential|login|private/i.test(value.name)?'Private operation: payload not retained.':preview({data:value.data,error:value.error},outputs);row.status=value.ok===false?'failed':'completed';
  }
  if(rows.length>100)rows.shift();
 }
 let size=0;return rows.reverse().filter(row=>{size+=JSON.stringify(row).length;return size<=32000;}).reverse();
}

export function skillActivity(receipt:{id:string;action:string;name:string;summary:string}):Activity {
 return {id:'skill:'+receipt.id,name:clean(receipt.action+' skill: '+receipt.name).slice(0,140),input:'',output:clean(receipt.summary).slice(0,3000),status:'completed'};
}

/** Durable, already-curated evidence independent of Remember's private transcript.
 * Per-conversation newest 100 / 32 KiB bound; no raw tool payload is stored here. */
export class ActivityStore {
 private db:DatabaseSync;
 constructor(file:string){this.db=new DatabaseSync(file);chmodSync(file,0o600);this.db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS activity(chat TEXT PRIMARY KEY, evidence TEXT NOT NULL); CREATE TABLE IF NOT EXISTS notice_ids(chat TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(chat,id))');}
 get(chat:string):Activity[]{const row=this.db.prepare('SELECT evidence FROM activity WHERE chat=?').get(chat) as {evidence:string}|undefined;return row?JSON.parse(row.evidence):[];}
 save(chat:string,rows:Activity[]){let size=0;const bounded=rows.slice(-100).reverse().filter(row=>{size+=JSON.stringify(row).length;return size<=32000;}).reverse();this.db.prepare('INSERT INTO activity VALUES (?,?) ON CONFLICT(chat) DO UPDATE SET evidence=excluded.evidence').run(chat,JSON.stringify(bounded));}
 // Stable notice identity outlives the bounded visible ring, so eviction is not replay.
 appendOnce(chat:string,row:Activity){this.db.exec('BEGIN IMMEDIATE');try{if(this.db.prepare('INSERT OR IGNORE INTO notice_ids VALUES (?,?)').run(chat,row.id).changes)this.save(chat,[...this.get(chat),row]);this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}}
 remove(chat:string){this.db.prepare('DELETE FROM activity WHERE chat=?').run(chat);this.db.prepare('DELETE FROM notice_ids WHERE chat=?').run(chat);}
 close(){this.db.close();}
}
