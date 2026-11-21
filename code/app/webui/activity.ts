import type { Entry } from '../types.ts';
import { createHash } from 'node:crypto';
export type Activity={id:string;name:string;input:string;output:string;status:'requested'|'completed'|'failed'};
// Curated evidence, not arbitrary tool argument/config dumps. Render only as text.
const inputs=new Set(['action','command','cwd','path','file','file_path','paths','query','queries','pattern','url','urls','name','goal','offset','limit','start_line','start_column']);
const outputs=new Set(['stdout','stderr','output','content','text','error','message','path','file','files','file_path','operation','title','url','results','matches','excerpt','snippet','start_line','end_line','data','exit_code','exitCode','ok']);
function clean(text:string):string {
 return text.replace(/(["']?(?:authorization|password|passwd|token|api[_-]?key|secret|cookie)["']?\s*[:=]\s*["']?(?:(?:bearer|basic)\s+)?)[^\s"'&,;}]+/gi,'$1[redacted]')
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
   // File edits show operation/path markers, never source bodies or replacements.
   if(value.tool==='apply_patch'&&typeof args?.patch==='string')args={paths:args.patch.split('\n').filter((line:string)=>/^\*\*\* (?:Add|Update|Delete) File: /.test(line)).slice(0,12)};
   rows.push({id:identity(entry.content),name:clean(value.tool).slice(0,100),input:preview(args,inputs),output:'',status:'requested'});
  }
  else if(entry.role==='tool'&&typeof value.name==='string'){
   let row=rows.at(-1);if(!row||row.name!==value.name||row.status!=='requested'){row={id:identity(entry.content),name:clean(value.name).slice(0,100),input:'',output:'',status:'requested'};rows.push(row);}
   row.output=preview({data:value.data,error:value.error},outputs);row.status=value.ok===false?'failed':'completed';
  }
  if(rows.length>100)rows.shift();
 }
 // Whole response evidence bound, retain the newest activity rather than oldest.
 let size=0;return rows.reverse().filter(row=>{size+=JSON.stringify(row).length;return size<=32000;}).reverse();
}
