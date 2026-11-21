import { createHash } from 'node:crypto';
import type { Entry } from '../types.ts';

/** WebUI presentation metadata only; never add clock data to model transcripts. */
export type MessageTime={index:number;key:string;at:string};
const key=(entry:Entry)=>createHash('sha256').update(JSON.stringify([entry.role,entry.content])).digest('hex');
export const messageTime=(index:number,entry:Entry,at:string):MessageTime=>({index,key:key(entry),at});
export function timedHistory(history:Entry[],times:MessageTime[]=[]):(Entry&{recordedAt?:string})[]{
 const byIndex=new Map((Array.isArray(times)?times:[]).filter(time=>time&&Number.isSafeInteger(time.index)&&typeof time.at==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time.at)&&Number.isFinite(Date.parse(time.at))).map(time=>[time.index,time]));
 return history.map((entry,index)=>{const time=byIndex.get(index);return time&&time.key===key(entry)?{...entry,recordedAt:time.at}:entry;});
}
