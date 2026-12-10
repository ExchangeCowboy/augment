import {publicationForget} from '../cortex/store.ts';
import { DatabaseSync } from 'node:sqlite';
import { existsSync,mkdirSync, chmodSync,readFileSync,writeFileSync,renameSync,unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { Entry } from '../../app/types.ts';

export const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export type Source={id:string;session:string;position:number;role:string;content:string;recorded_at:string;start?:number;end?:number};
export type Candidate={text:string;subject:string;type:'statement'|'inference';qualifier:string;sources:{id:string;quote:string}[]};
/** Secrets are not evidence. Tool arguments/results are deliberately never captured. */
export function observed(entry:Entry):string {
 if(entry.role==='tool') {try{const v=JSON.parse(entry.content);return JSON.stringify({name:typeof v.name==='string'?v.name:'tool',ok:v.ok===true,data:{message:'Payload omitted for privacy.'}});}catch{return '[Tool payload omitted for privacy.]';}}
 if(entry.role==='assistant'){try{if(JSON.parse(entry.content)?.kind==='tool')return '[Structured tool invocation omitted for privacy.]';}catch{}}
 return entry.content.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,'[Private key omitted]').replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|(?:password|api[_ -]?key|access[_ -]?token|secret)\s*[:=]\s*\S+)/gi,'[Credential omitted]');
}
export class RememberStore {
 readonly supportsImages=true;
 readonly file:string;readonly scope:string;readonly root:string;
 constructor(root:string,scope='local-owner'){this.root=root;this.file=join(root,'memory','mainmemory.db');this.scope=scope;}
 private db(){mkdirSync(join(this.file,'..'),{recursive:true,mode:0o700});const db=new DatabaseSync(this.file);
 // Install waiting before the first schema read: another process may hold an exclusive commit lock.
 db.exec("PRAGMA busy_timeout=5000");
 try {
 const version=Number(db.prepare('PRAGMA user_version').get()?.user_version);
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
 if((version!==2&&tables.length)||(![0,2].includes(version))){throw Error('Incompatible mainmemory.db (this runtime requires schema 2). Database preserved; explicitly move/remove the old database before starting a new memory. No automatic migration or erase.');}
 chmodSync(this.file,0o600);db.exec(`PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS counters(kind TEXT PRIMARY KEY,n INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(scope TEXT,id TEXT,handle TEXT,PRIMARY KEY(scope,id),UNIQUE(scope,handle));
 CREATE TABLE IF NOT EXISTS images(scope TEXT,message TEXT,payload TEXT,PRIMARY KEY(scope,message));
 CREATE TABLE IF NOT EXISTS messages(scope TEXT,id TEXT,session TEXT,position INTEGER,role TEXT,content TEXT,recorded_at TEXT,complete INTEGER,PRIMARY KEY(scope,id),UNIQUE(scope,session,position));
 CREATE VIRTUAL TABLE IF NOT EXISTS source_fts USING fts5(scope UNINDEXED,id UNINDEXED,content);
 CREATE TABLE IF NOT EXISTS memory(scope TEXT,id TEXT,text TEXT,subject TEXT,type TEXT,qualifier TEXT,attribution TEXT,PRIMARY KEY(scope,id));
 CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(scope UNINDEXED,id UNINDEXED,text);
 CREATE TABLE IF NOT EXISTS memory_sources(scope TEXT,memory TEXT,source TEXT,quote TEXT,PRIMARY KEY(scope,memory,source));
 CREATE TABLE IF NOT EXISTS relations(scope TEXT,id TEXT,target TEXT,source TEXT,reversed_by TEXT,PRIMARY KEY(scope,id),UNIQUE(scope,target,source));
 CREATE TABLE IF NOT EXISTS tombstones(scope TEXT,kind TEXT,id TEXT,PRIMARY KEY(scope,kind,id));
 CREATE TABLE IF NOT EXISTS batches(scope TEXT,id TEXT,sources TEXT,candidates TEXT,outcome TEXT,attempts INTEGER,PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS slots(scope TEXT,batch TEXT,slot INTEGER,memory TEXT,error TEXT,PRIMARY KEY(scope,batch,slot));
 CREATE TABLE IF NOT EXISTS tidbit_relations(scope TEXT,memory TEXT,target TEXT,kind TEXT,status TEXT,PRIMARY KEY(scope,memory,target,kind));
 CREATE TABLE IF NOT EXISTS proposals(scope TEXT,id TEXT,target TEXT,before TEXT,after TEXT,sources TEXT,state TEXT,PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS stack_state(scope TEXT,kind TEXT,id TEXT,payload TEXT,revision INTEGER NOT NULL,PRIMARY KEY(scope,kind,id));
 CREATE TABLE IF NOT EXISTS stack_revisions(scope TEXT,kind TEXT,id TEXT,revision INTEGER,payload TEXT,sources TEXT,recorded_at TEXT,PRIMARY KEY(scope,kind,id,revision));
 CREATE TABLE IF NOT EXISTS stack_sources(scope TEXT,kind TEXT,id TEXT,source TEXT,PRIMARY KEY(scope,kind,id,source));
 INSERT INTO source_fts(source_fts,rank) VALUES('secure-delete',1);
 INSERT INTO memory_fts(memory_fts,rank) VALUES('secure-delete',1); PRAGMA user_version=2;`);return db;
 }catch(error){db.close();throw error;}}
 transaction<T>(fn:(db:DatabaseSync)=>T):T{const db=this.db();try{db.exec('BEGIN IMMEDIATE');const out=fn(db);db.exec('COMMIT');return out;}catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e;}finally{db.close();}}
 private gone(db:DatabaseSync,kind:string,id:string){return !!db.prepare('SELECT 1 FROM tombstones WHERE scope=? AND kind=? AND id=?').get(this.scope,kind,id);}
 private allocate(db:DatabaseSync,kind:'m'|'c'):string {
 const row=db.prepare('INSERT INTO counters VALUES(?,1) ON CONFLICT(kind) DO UPDATE SET n=n+1 RETURNING n').get(kind);
 if(!Number.isSafeInteger(Number(row?.n)))throw Error('Remember identifier space exhausted.');
 return `${kind}-${row!.n}`;
 }
 /** Harness handles are independent of public conversation references, never accepted by recall APIs. */
 private conversation(db:DatabaseSync,handle:string,create=false):string|undefined {
 const row=db.prepare('SELECT id FROM sessions WHERE scope=? AND handle=?').get(this.scope,handle);
 if(row)return String(row.id);
 if(!create)return;
 const id=this.allocate(db,'c');db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(this.scope,id,handle);return id;
 }
 private metadata(entry:Entry,position:number,id:string){
 Object.defineProperties(entry,{memoryPosition:{value:position,writable:true,configurable:true,enumerable:false},memoryId:{value:id,writable:true,configurable:true,enumerable:false}});
 }
 async save(handle:string,history:Entry[],complete=true){const metadata:{entry:Entry;position:number;id:string}[]=[];this.transaction(db=>{
 const session=this.conversation(db,handle,true)!;
 if(this.gone(db,'session',session))return;
 let next=Number(db.prepare('SELECT COALESCE(MAX(position),-1)+1 AS n FROM messages WHERE scope=? AND session=?').get(this.scope,session)!.n);
 for(const entry of history)if(entry.memoryPosition!==undefined)next=Math.max(next,entry.memoryPosition+1);
 for(const entry of history){
 const position=entry.memoryPosition??next++;
 const id=entry.memoryId??this.allocate(db,'m');
 metadata.push({entry,position,id});
 if(this.gone(db,'source',id))continue;
 const content=observed(entry);const imagePayload=JSON.stringify({images:entry.images??[],files:entry.files??[]});const priorImages=db.prepare('SELECT payload FROM images WHERE scope=? AND message=?').get(this.scope,id);if(priorImages&&priorImages.payload!==imagePayload)throw Error('Recorded images are immutable');db.prepare('INSERT OR IGNORE INTO images VALUES(?,?,?)').run(this.scope,id,imagePayload);const old=db.prepare('SELECT content,role,session,position FROM messages WHERE scope=? AND id=?').get(this.scope,id);
 if(old){if(old.content!==content||old.role!==entry.role||old.session!==session||old.position!==position)throw Error('Recorded source is immutable; use explicit correction or forget.');db.prepare('UPDATE messages SET complete=? WHERE scope=? AND id=?').run(Number(complete),this.scope,id);continue;}
 db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?)').run(this.scope,id,session,position,entry.role,content,new Date().toISOString(),Number(complete));
 db.prepare('INSERT INTO source_fts(scope,id,content) VALUES(?,?,?)').run(this.scope,id,content);
 }});for(const {entry,position,id}of metadata)this.metadata(entry,position,id);}
 async retain(handle:string,history:Entry[]):Promise<Entry[]>{return this.transaction(db=>{const session=this.conversation(db,handle);return history.filter(entry=>entry.memoryId===undefined||(!this.gone(db,'session',session??'')&&!this.gone(db,'source',entry.memoryId)));});}
 async load(handle:string):Promise<Entry[]>{return this.transaction(db=>{
 const session=this.conversation(db,handle)??(/^c-[1-9]\d*$/.test(handle)?handle:undefined);
 if(!session)return [];
 return (db.prepare('SELECT id,role,content,position FROM messages WHERE scope=? AND session=? ORDER BY position').all(this.scope,session) as (Source&{role:Entry['role']})[]).map(row=>{const saved=db.prepare('SELECT payload FROM images WHERE scope=? AND message=?').get(this.scope,row.id);const entry:Entry={role:row.role,content:row.content,...(saved?(()=>{const refs=JSON.parse(String(saved.payload));return {...(refs.images?.length?{images:refs.images}:{}),...(refs.files?.length?{files:refs.files}:{})};})():{})};this.metadata(entry,row.position,row.id);return entry;});
 });}
 source(id:string):Source {return this.transaction(db=>this.sourceIn(db,id));}
 private sourceIn(db:DatabaseSync,id:string):Source{if(!/^m-[1-9]\d*$/.test(id))throw Error(`Expected a message ID (m-<number>) for more/source, not ${id}. Use all with a conversation ID (c-<number>).`);const row=db.prepare('SELECT id,session,position,role,content,recorded_at FROM messages WHERE scope=? AND id=?').get(this.scope,id);if(!row)throw Error(this.gone(db,'source',id)?'Source deleted.':'Source missing or inaccessible.');return row as Source;}
 private warnings(db:DatabaseSync,target:string){return db.prepare('SELECT r.id,r.source,m.content AS correction,r.reversed_by,rev.content AS reversal FROM relations r JOIN messages m ON m.scope=r.scope AND m.id=r.source LEFT JOIN messages rev ON rev.scope=r.scope AND rev.id=r.reversed_by WHERE r.scope=? AND r.target=? ORDER BY r.id').all(this.scope,target);}
 search(query:string,limit=5){if(typeof query!=='string'||!query.trim())throw Error('A nonempty query is required.');const terms=query.match(/[\p{L}\p{N}_]+/gu)?.slice(0,20).map(t=>'"'+t+'"').join(' OR ');if(!terms)return [];
 return this.transaction(db=>{const rows=db.prepare(`SELECT q.*,p.payload AS profile,
 q.rank-COALESCE(json_extract(p.payload,'$.importance'),0)*4-COALESCE(json_extract(p.payload,'$.relevance'),0)*2
 +CASE json_extract(p.payload,'$.currency') WHEN 'stale' THEN 1 WHEN 'historical' THEN 0.5 ELSE 0 END
 +CASE json_extract(p.payload,'$.support') WHEN 'disputed' THEN 1 WHEN 'direct' THEN -0.5 ELSE 0 END
 +CASE WHEN EXISTS(SELECT 1 FROM stack_state r WHERE r.scope=? AND r.kind='reconciliation' AND json_extract(r.payload,'$.target')=q.id AND json_extract(r.payload,'$.kind')='supersedes') THEN 6 ELSE 0 END AS selection_rank
 FROM (SELECT id,snippet(source_fts,2,'','',' … ',30) AS text,'source' AS kind,bm25(source_fts) AS rank FROM source_fts WHERE source_fts MATCH ? AND scope=? UNION ALL SELECT id,text,'memory' AS kind,bm25(memory_fts) AS rank FROM memory_fts WHERE memory_fts MATCH ? AND scope=?) q
 LEFT JOIN stack_state p ON p.scope=? AND p.kind='fact' AND p.id=q.id ORDER BY selection_rank,q.id LIMIT ?`).all(this.scope,terms,this.scope,terms,this.scope,this.scope,limit);
 const seen=new Set<string>();return rows.sort((a,b)=>a.kind===b.kind?0:a.kind==='memory'?-1:1).map(row=>{const sources=row.kind==='source'?[row.id as string]:db.prepare('SELECT source FROM memory_sources WHERE scope=? AND memory=?').all(this.scope,row.id).map(v=>v.source as string);return {...row,profile:row.profile?JSON.parse(String(row.profile)):null,documents:row.kind==='memory'?db.prepare("SELECT d.id AS path FROM stack_state d,json_each(d.payload,'$.facts') f WHERE d.scope=? AND d.kind='document' AND f.value=?").all(this.scope,row.id):[],...(row.kind==='source'?{message_id:String(row.id),conversation_id:this.sourceIn(db,String(row.id)).session}:{}),id:String(row.id),kind:String(row.kind),text:String(row.text).slice(0,500),details:row.kind==='memory'?db.prepare('SELECT subject,type,qualifier,attribution FROM memory WHERE scope=? AND id=?').get(this.scope,row.id):{type:'recorded statement, not independently verified'},relations:db.prepare('SELECT memory,target,kind,status FROM tidbit_relations WHERE scope=? AND (memory=? OR target=?)').all(this.scope,row.id,row.id),attribution:row.kind==='source'?this.sourceIn(db,row.id as string).role:db.prepare('SELECT attribution FROM memory WHERE scope=? AND id=?').get(this.scope,row.id)?.attribution,sources:sources.map(id=>{const v=this.sourceIn(db,id);return {...v,message_id:v.id,conversation_id:v.session,content:v.content.slice(0,240),contentTotal:v.content.length};}),warnings:[...new Map([...this.warnings(db,row.id as string),...sources.flatMap(id=>this.warnings(db,id))].map(v=>[String(v.id),v])).values()]};}).filter(row=>{if(row.kind==='memory'){row.sources.forEach(v=>seen.add(v.id));return true;}if(seen.has(row.id))return false;seen.add(row.id);return true;});});}
 private requireConversation(db:DatabaseSync,id:string){
 if(/^m-[1-9]\d*$/.test(id)){const source=this.sourceIn(db,id);throw Error(`${id} is a message ID, not a conversation ID. Its conversation is ${source.session}; use all(reference="${source.session}") or more(reference="${id}").`);}
 if(!/^c-[1-9]\d*$/.test(id))throw Error('Expected a conversation ID (c-<number>) for all/session. Get it from search results; more expects a message ID (m-<number>).');
 }
 page(session:string,cursor?:string,maxCharacters=9000){maxCharacters=Math.max(1000,maxCharacters);return this.transaction(db=>{this.requireConversation(db,session);if(this.gone(db,'session',session))throw Error('Session deleted.');let after=-1,offset=0,end:number;
 const last=db.prepare('SELECT MAX(position) AS n FROM messages WHERE scope=? AND session=?').get(this.scope,session);if(last?.n===null||!last)throw Error('Session missing or inaccessible.');end=Number(last.n);
 if(cursor){let v;try{v=JSON.parse(Buffer.from(cursor,'base64url').toString());}catch{throw Error('Invalid cursor.');}if(v.scope!==this.scope||v.session!==session||!Number.isSafeInteger(v.after)||!Number.isSafeInteger(v.end)||!Number.isSafeInteger(v.offset??0)||v.after < -1||v.end<0||v.end>end||(v.offset??0)<0)throw Error('Invalid cursor scope/range.');after=v.after;end=v.end;offset=v.offset??0;}
 const rows=db.prepare('SELECT id,session,position,role,content,recorded_at FROM messages WHERE scope=? AND session=? AND position>=? AND position<=? ORDER BY position').all(this.scope,session,Math.max(0,after),end) as Source[];
 const entries:unknown[]=[];let used=0;let nextAfter=after,nextOffset=offset;
 for(const row of rows){if(row.position===after&&offset===0)continue;const begin=row.position===after?offset:0;const warnings=this.warnings(db,row.id);const overhead=Buffer.byteLength(JSON.stringify({...row,content:'',warnings}));const available=Math.max(0,maxCharacters-used-overhead-400);if(available<100)break;
 // UTF-8 byte-bound chunks, never silently clipped: explicit offsets and continuation.
 let finish=Math.min(row.content.length,begin+Math.floor(available/4));if(finish>begin&&finish<row.content.length&&/[\uD800-\uDBFF]/.test(row.content[finish-1]))finish--;
 const item={...row,message_id:row.id,conversation_id:row.session,content:row.content.slice(begin,finish),contentStart:begin,contentEnd:finish,contentTotal:row.content.length,warnings};const bytes=Buffer.byteLength(JSON.stringify(item));if(bytes>maxCharacters-used)break;entries.push(item);used+=bytes;nextAfter=row.position;nextOffset=finish<row.content.length?finish:0;if(nextOffset)break;
 }
 if(!entries.length&&rows.some(row=>row.position>after||(row.position===after&&offset)))throw Error("Evidence warnings exceed page budget; increase budget.");
 const hasMore=nextOffset>0||rows.some(row=>row.position>nextAfter);return {session,snapshotEnd:end,entries,cursor:hasMore?Buffer.from(JSON.stringify({scope:this.scope,session,after:nextAfter,offset:nextOffset,end})).toString('base64url'):null};});}
 more(id:string,maxCharacters=5000){const source=this.source(id);const last=this.transaction(db=>Number(db.prepare('SELECT MAX(position) AS n FROM messages WHERE scope=? AND session=?').get(this.scope,source.session)?.n));return this.page(source.session,Buffer.from(JSON.stringify({scope:this.scope,session:source.session,after:Math.max(-1,source.position-2),end:Math.min(last,source.position+2),offset:0})).toString('base64url'),maxCharacters);}
 correct(target:string,current:string,reverse?:string){return this.transaction(db=>{const owner=this.sourceIn(db,current);if(owner.role!=='user')throw Error('Current owner message required.');if(reverse){const relation=db.prepare('SELECT * FROM relations WHERE scope=? AND id=? AND target=?').get(this.scope,reverse,target);if(!relation)throw Error('Relation missing or inaccessible.');db.prepare('UPDATE relations SET reversed_by=COALESCE(reversed_by,?) WHERE scope=? AND id=?').run(current,this.scope,reverse);return {relation:reverse,reversed:true};}
 if(!db.prepare('SELECT 1 FROM messages WHERE scope=? AND id=? UNION SELECT 1 FROM memory WHERE scope=? AND id=?').get(this.scope,target,this.scope,target))throw Error('Target missing or inaccessible.');if(current===target)throw Error('Correction must select earlier evidence.');const id=digest([this.scope,target,current]);db.prepare('INSERT OR IGNORE INTO relations VALUES(?,?,?,?,NULL)').run(this.scope,id,target,current);return {relation:id,target,current,status:'challenged; original retained, no replacement inferred'};});}
 preview(kind:'source'|'session',id:string){return this.transaction(db=>{if(kind==='session')this.requireConversation(db,id);const sources=kind==='source'?[this.sourceIn(db,id).id]:(db.prepare('SELECT id FROM messages WHERE scope=? AND session=? ORDER BY position').all(this.scope,id).map(v=>v.id as string));if(!sources.length)throw Error('No accessible sources.');return {kind,id,sources,receipt:digest([this.scope,kind,id,sources]),consequences:'Deletes selected sources, associated tidbits (including multi-source claims), relations, affected Dream payloads/receipts and identity proposals. Source-dependent Cortex publications are removed or restored to their pre-Dream baseline; their tracked native revision files and related memory links are erased. Unrelated documents survive. Loaded transcripts are filtered on subsequent save/load. Forgetting the active whole session requires /new before durable recording can resume. External backups and already delivered model context cannot be recalled.'};});}
 forget(kind:'source'|'session',id:string,receipt:string){const preview=this.preview(kind,id);if(receipt!==preview.receipt)throw Error('Deletion preview changed; preview again.');const restores:{file:string;before:string|null;after:string|null}[]=[];try{return this.transaction(db=>{
 // Recheck exact set under writer lock.
 const sources=kind==='source'?[this.sourceIn(db,id).id]:db.prepare('SELECT id FROM messages WHERE scope=? AND session=? ORDER BY position').all(this.scope,id).map(v=>v.id as string);
 if(digest([this.scope,kind,id,sources])!==receipt)throw Error('Deletion scope changed.');
 for(const source of sources){const ids=db.prepare('SELECT memory FROM memory_sources WHERE scope=? AND source=?').all(this.scope,source);for(const row of ids){db.prepare('DELETE FROM memory WHERE scope=? AND id=?').run(this.scope,row.memory);db.prepare('DELETE FROM memory_fts WHERE scope=? AND id=?').run(this.scope,row.memory);db.prepare('DELETE FROM memory_sources WHERE scope=? AND memory=?').run(this.scope,row.memory);db.prepare('DELETE FROM tidbit_relations WHERE scope=? AND (memory=? OR target=?)').run(this.scope,row.memory,row.memory);db.prepare('DELETE FROM relations WHERE scope=? AND target=?').run(this.scope,row.memory);}
 db.prepare('DELETE FROM relations WHERE scope=? AND (target=? OR source=? OR reversed_by=?)').run(this.scope,source,source,source);
 db.prepare('DELETE FROM images WHERE scope=? AND message=?').run(this.scope,source);db.prepare('DELETE FROM source_fts WHERE scope=? AND id=?').run(this.scope,source);db.prepare('DELETE FROM messages WHERE scope=? AND id=?').run(this.scope,source);db.prepare('INSERT OR IGNORE INTO tombstones VALUES(?,?,?)').run(this.scope,'source',source);
 }
 // Restore applied managed sections before erasing proposal undo material. Conflict refuses deletion.
 const applied=db.prepare("SELECT * FROM proposals WHERE scope=? AND state='applied' ORDER BY rowid DESC").all(this.scope);
 const states=new Map<string,{before:string|null;after:string|null}>();
 for(const proposal of applied){const file=join(this.root,'identity',String(proposal.target)+'.md');let state=states.get(file);if(!state){const original=readFileSync(file,'utf8');state={before:original,after:original};states.set(file,state);}if(state.after!==proposal.after)throw Error('Applied identity proposal changed; undo/review it before forget. No deletion committed.');state.after=String(proposal.before);}
 // Forget invalidates complete derived records, including history that cited the
 // deleted source. Do not leave forgotten text in projections or Dream checkpoints.
 const affected=new Map<string,{kind:string;id:string}>();
 for(const source of sources)for(const row of db.prepare(`SELECT kind,id FROM stack_sources WHERE scope=? AND source=? UNION SELECT r.kind,r.id FROM stack_revisions r,json_each(r.sources) s WHERE r.scope=? AND s.value=?`).all(this.scope,source,this.scope,source))affected.set(String(row.kind)+':'+String(row.id),{kind:String(row.kind),id:String(row.id)});
 for(const {kind,id}of affected.values()){
 if(kind==='reconciliation'){const row=db.prepare("SELECT payload FROM stack_state WHERE scope=? AND kind='reconciliation' AND id=?").get(this.scope,id);if(row){const value=JSON.parse(String(row.payload));db.prepare('DELETE FROM tidbit_relations WHERE scope=? AND memory=? AND target=? AND kind=?').run(this.scope,value.replacement,value.target,value.kind);}}
 if(this.scope==='local-owner'&&kind==='document'){const row=db.prepare("SELECT payload FROM stack_state WHERE scope=? AND kind='document' AND id=?").get(this.scope,id);if(row)for(const change of publicationForget(this.root,JSON.parse(String(row.payload))))states.set(change.file,{before:change.before,after:change.after});}
 db.prepare('DELETE FROM stack_state WHERE scope=? AND kind=? AND id=?').run(this.scope,kind,id);
 db.prepare('DELETE FROM stack_revisions WHERE scope=? AND kind=? AND id=?').run(this.scope,kind,id);
 db.prepare('DELETE FROM stack_sources WHERE scope=? AND kind=? AND id=?').run(this.scope,kind,id);
 if(this.scope==='local-owner'&&kind==='view'&&['core','unfinished'].includes(id)){
 const file=join(this.root,'memory',id==='core'?'corememory.md':'unfinished.md');
 try{const before=readFileSync(file,'utf8');states.set(file,{before,after:''});}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 }
 // Validate every target before publishing any; handled failures restore only our own bytes.
 const current=(file:string)=>existsSync(file)?readFileSync(file,'utf8'):null;
 for(const [file,state]of states)if(current(file)!==state.before)throw Error('Derived file changed before forget.');
 for(const [file,state]of states){const temp=`${file}.${randomUUID()}.tmp`;try{if(state.after!==null)writeFileSync(temp,state.after,{flag:'wx',mode:0o600});if(current(file)!==state.before)throw Error('Derived file changed before forget publication.');if(state.after===null){if(state.before!==null)unlinkSync(file);}else renameSync(temp,file);restores.push({file,...state});}finally{try{unlinkSync(temp);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}}
 // Bounded KISS: clear all owner Dream work/proposals to ensure no payload retains deleted words.
 db.prepare('DELETE FROM slots WHERE scope=?').run(this.scope);db.prepare('DELETE FROM batches WHERE scope=?').run(this.scope);db.prepare('DELETE FROM proposals WHERE scope=?').run(this.scope);
 if(kind==='session'){/* Retain the harness handle tombstone so stale saves cannot allocate/revive it. */db.prepare('INSERT OR IGNORE INTO tombstones VALUES(?,?,?)').run(this.scope,'session',id);}
 return {deleted:sources.length,scope:kind,id};});}catch(error){for(const state of restores.reverse()){if((existsSync(state.file)?readFileSync(state.file,"utf8"):null)===state.after){if(state.before===null){if(existsSync(state.file))unlinkSync(state.file);}else writeFileSync(state.file,state.before,{mode:0o600});}}throw error;}}
 async remove(handle:string){const session=this.transaction(db=>this.conversation(db,handle));if(!session)return;const sources=this.transaction(db=>Number(db.prepare('SELECT COUNT(*) AS n FROM messages WHERE scope=? AND session=?').get(this.scope,session)!.n));if(sources){const preview=this.preview('session',session);this.forget('session',session,preview.receipt);}else this.transaction(db=>{db.prepare('INSERT OR IGNORE INTO tombstones VALUES(?,?,?)').run(this.scope,'session',session);});}
 pending(maxCharacters=6000):Source[]{return this.transaction(db=>{
 const covered=new Map<string,number>();for(const row of db.prepare('SELECT sources FROM batches WHERE scope=?').all(this.scope))for(const range of JSON.parse(row.sources as string))covered.set(range.id,Math.max(covered.get(range.id)??0,range.end));
 const rows=db.prepare("SELECT id,session,position,role,content,recorded_at FROM messages WHERE scope=? AND complete=1 AND role IN ('user','assistant') ORDER BY recorded_at,session,position").all(this.scope) as Source[];
 let size=0;const selected:Source[]=[];for(const row of rows){const start=covered.get(row.id)??0;if(start>=row.content.length)continue;const available=maxCharacters-size-500;if(available<200)break;let end=Math.min(row.content.length,start+Math.floor(available/4));if(end<row.content.length&&/[\uD800-\uDBFF]/.test(row.content[end-1]))end--;const fragment={...row,content:row.content.slice(start,end),start,end};selected.push(fragment);size+=Buffer.byteLength(JSON.stringify(fragment));if(end<row.content.length)break;}return selected;});}
 batch(sources:Source[],receipt?:string){const ids=sources.map(v=>({id:v.id,start:v.start??0,end:v.end??v.content.length})),id=digest(receipt?[this.scope,ids,receipt]:[this.scope,ids]);this.transaction(db=>{for(const source of sources){const now=this.sourceIn(db,source.id);if(now.content.slice(source.start??0,source.end??now.content.length)!==source.content)throw Error('Source changed.');}db.prepare("INSERT OR IGNORE INTO batches VALUES(?,?,?,NULL,'pending',0)").run(this.scope,id,JSON.stringify(ids));});return id;}
 work(id:string){return this.transaction(db=>{const row=db.prepare('SELECT * FROM batches WHERE scope=? AND id=?').get(this.scope,id);if(!row)throw Error('Dream batch missing or deleted.');return {...row,outcome:String(row.outcome),attempts:Number(row.attempts),sources:JSON.parse(row.sources as string).map((range:{id:string;start:number;end:number})=>{const source=this.sourceIn(db,range.id);return {...source,...range,content:source.content.slice(range.start,range.end)};}),candidates:row.candidates?JSON.parse(row.candidates as string):null};});}
 retry(id:string){this.transaction(db=>{const row=db.prepare('SELECT candidates,outcome FROM batches WHERE scope=? AND id=?').get(this.scope,id);if(!row)throw Error("Batch missing/deleted.");if(!["partial","failed-envelope"].includes(String(row.outcome)))throw Error("Only failed work may be explicitly retried.");db.prepare('UPDATE batches SET attempts=? WHERE scope=? AND id=?').run(row.candidates?1:0,this.scope,id);});}
 failures(id:string){return this.transaction(db=>db.prepare('SELECT slot,error FROM slots WHERE scope=? AND batch=? AND error IS NOT NULL').all(this.scope,id));}
 repair(id:string,repairs:unknown[]){this.transaction(db=>{const batch=db.prepare('SELECT candidates FROM batches WHERE scope=? AND id=?').get(this.scope,id);if(!batch?.candidates)throw Error("Batch missing/deleted.");const saved=JSON.parse(batch.candidates as string);for(const repair of repairs){const v=repair as {slot:number;candidate:unknown};if(!Number.isSafeInteger(v.slot)||!db.prepare('SELECT 1 FROM slots WHERE scope=? AND batch=? AND slot=? AND memory IS NULL AND error IS NOT NULL').get(this.scope,id,v.slot))throw Error("Only failed candidate slots can be repaired.");saved[v.slot]=v.candidate;}db.prepare('UPDATE batches SET candidates=? WHERE scope=? AND id=?').run(JSON.stringify(saved),this.scope,id);});this.commit(id,[]);}
 reports(){return this.transaction(db=>db.prepare('SELECT id,outcome,attempts,(SELECT COUNT(*) FROM slots WHERE slots.scope=batches.scope AND slots.batch=batches.id AND error IS NOT NULL) AS failed FROM batches WHERE scope=? ORDER BY rowid DESC').all(this.scope));}
 commit(id:string,candidates:unknown[]|null,envelopeError?:string){return this.transaction(db=>{const batch=db.prepare('SELECT * FROM batches WHERE scope=? AND id=?').get(this.scope,id);if(!batch)throw Error('Dream batch deleted; stale retry denied.');const ranges=JSON.parse(batch.sources as string) as {id:string;start:number;end:number}[];const ids=ranges.map(v=>v.id);for(const source of ids)this.sourceIn(db,source);
 if(envelopeError){db.prepare("UPDATE batches SET outcome='failed-envelope',attempts=attempts+1 WHERE scope=? AND id=?").run(this.scope,id);return;}
 const saved=batch.candidates?JSON.parse(batch.candidates as string):candidates;if(!Array.isArray(saved))throw Error('Invalid candidate envelope.');
 if(!batch.candidates)db.prepare('UPDATE batches SET candidates=? WHERE scope=? AND id=?').run(JSON.stringify(saved),this.scope,id);
 saved.forEach((value:unknown,slot:number)=>{if(db.prepare('SELECT memory FROM slots WHERE scope=? AND batch=? AND slot=? AND memory IS NOT NULL AND error IS NULL').get(this.scope,id,slot))return;
 try{const v=value as Candidate;if(!v||typeof v.text!=='string'||!v.text.trim()||typeof v.subject!=='string'||typeof v.qualifier!=='string'||!['statement','inference'].includes(v.type)||!Array.isArray(v.sources)||!v.sources.length)throw Error('Invalid candidate fields.');if(observed({role:'user',content:v.text})!==v.text)throw Error('Credential-like candidate denied.');const roles:string[]=[];
 for(const ref of v.sources){if(!ids.includes(ref.id)||typeof ref.quote!=='string'||!ref.quote)throw Error('Source outside fixed batch.');const source=this.sourceIn(db,ref.id);if(!['user','assistant'].includes(source.role)||!ranges.some(range=>range.id===ref.id&&source.content.slice(range.start,range.end).includes(ref.quote)))throw Error('Quote/role mismatch.');roles.push(source.role);}
 const attribution=[...new Set(roles)].sort().join('+'),memory=digest([this.scope,v.text,v.subject,v.type,v.qualifier,attribution]);
 db.prepare('INSERT OR IGNORE INTO memory VALUES(?,?,?,?,?,?,?)').run(this.scope,memory,v.text,v.subject,v.type,v.qualifier,attribution);if(!db.prepare('SELECT 1 FROM memory_fts WHERE scope=? AND id=?').get(this.scope,memory))db.prepare('INSERT INTO memory_fts(scope,id,text) VALUES(?,?,?)').run(this.scope,memory,v.text);
 for(const ref of v.sources)db.prepare('INSERT OR IGNORE INTO memory_sources VALUES(?,?,?,?)').run(this.scope,memory,ref.id,ref.quote);
 let relationError:string|null=null;
 const relations=(value as Candidate&{relations?:unknown}).relations;
 if(relations!==undefined){if(!Array.isArray(relations))relationError='Relation classification unresolved.';else for(const relation of relations){if(!relation||typeof relation.target!=='string'||!['related','change','disagreement','exception','supersedes'].includes(relation.kind)||!db.prepare('SELECT 1 FROM memory WHERE scope=? AND id=?').get(this.scope,relation.target)){relationError='Relation target/classification unresolved; evidence retained.';continue;}const status=relation.kind==='related'?'linked':'unresolved; no automatic latest-wins or supersession';db.prepare('INSERT OR IGNORE INTO tidbit_relations VALUES(?,?,?,?,?)').run(this.scope,memory,relation.target,relation.kind,status);if(relation.kind!=='related')relationError='Relation requires review; evidence retained.';}}
 db.prepare('INSERT OR REPLACE INTO slots VALUES(?,?,?,?,?)').run(this.scope,id,slot,memory,relationError);
 }catch{db.prepare('INSERT OR REPLACE INTO slots VALUES(?,?,?,NULL,?)').run(this.scope,id,slot,'Invalid candidate/source; explicit retry required.');}});
 const failed=db.prepare('SELECT COUNT(*) AS n FROM slots WHERE scope=? AND batch=? AND error IS NOT NULL').get(this.scope,id)?.n;
 db.prepare('UPDATE batches SET outcome=?,attempts=attempts+1 WHERE scope=? AND id=?').run(failed?'partial':saved.length?'indexed':'empty-unverified',this.scope,id);
 });}
}
