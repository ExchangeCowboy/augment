import {modDataDirectory} from "../../app/mod-data.ts";
import {DatabaseSync} from 'node:sqlite';
import {existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import type {Communication} from './tools/a2a/communications.ts';
/** Communication clock, not import clock. Unknown history sorts last; sequence breaks ties.
 * Cursors bind to the same immutable timestamp/sequence tuple as ORDER BY. */
export function communicationPage(root:string,local:string,options:{before?:string|number;limit?:number;taskId?:string;channels?:string[]}={}){
 const limit=options.limit??25;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100||options.taskId!==undefined&&!/^[A-Za-z0-9_-]{1,128}$/.test(options.taskId))throw Error('Invalid communication page');
 let cursor:[string,number]|undefined;
 if(options.before!==undefined){
  if(typeof options.before==='number'){if(!Number.isSafeInteger(options.before)||options.before<1)throw Error('Invalid communication cursor');}
  else {if(!/^[A-Za-z0-9_-]{1,256}$/.test(options.before))throw Error('Invalid communication cursor');const c=JSON.parse(Buffer.from(options.before,'base64url').toString());if(!Array.isArray(c)||c.length!==2||typeof c[0]!=='string'||c[0]!==''&&!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(c[0])||!Number.isSafeInteger(c[1])||c[1]<1)throw Error('Invalid communication cursor');cursor=c as [string,number];}
 }
 const path=join(modDataDirectory(root,'a2a'),'a2a.db');
 const empty={records:[] as Communication[],next:null as string|null,notice:'No captured participant communication. Historical short journal projections are not full messages. Missing historical content is not reconstructed.'};
 if(!existsSync(path))return empty;
 if(lstatSync(join(root,'data','a2a')).isSymbolicLink()||lstatSync(path).isSymbolicLink()||!lstatSync(path).isFile())throw Error('Invalid communication path');
 const db=new DatabaseSync(path,{readOnly:true});try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000');const identity=db.prepare("SELECT value FROM metadata WHERE key='local_agent_id'").get() as {value:string}|undefined;if(identity?.value!==local)throw Error('Communication identity mismatch');if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='communications' AND type='table'").get())return empty;
  const clock="COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ',at),'')";
  // Accept an older open client's sequence cursor by resolving its anchor, never sorting by arrival.
  if(typeof options.before==='number'&&options.before!==Number.MAX_SAFE_INTEGER){const row=db.prepare(`SELECT ${clock} AS clock,sequence FROM communications WHERE sequence=?`).get(options.before) as {clock:string;sequence:number}|undefined;if(!row)throw Error('Unknown communication anchor');cursor=[row.clock,row.sequence];}
  const channels=!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='communication_channels' AND type='table'").get();
  const scope=channels?" OR (channel IN (SELECT channel FROM communication_channels)"+(options.channels!==undefined?" AND channel IN (SELECT value FROM json_each(?))":"")+")":"";
  const records=db.prepare(`SELECT sequence,id,sender,recipient,kind,task_id AS taskId,text,at,${clock} AS clock FROM communications WHERE ${cursor?`(${clock},sequence)<(?,?) AND `:''}(sender=? OR recipient=?${scope}) AND (?='' OR task_id=?) ORDER BY ${clock} DESC,sequence DESC LIMIT ?`).all(...(cursor??[]),local,local,...(channels&&options.channels!==undefined?[JSON.stringify(options.channels)]:[]),options.taskId??'',options.taskId??'',limit+1) as (Communication&{clock:string})[];
  const more=records.length>limit;records.splice(limit);const last=records.at(-1);return {records:records.map(({clock,...record})=>record),next:more&&last?Buffer.from(JSON.stringify([last.clock,last.sequence])).toString('base64url'):null,notice:'Read-only authenticated participant and approved channel communication, newest communication time first. Unknown historical times sort last; local sequence breaks ties. Distributed origin clock skew may affect ordering. Missing historical full messages cannot be recovered.'};
 }finally{db.close();}
}
