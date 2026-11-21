import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {initializeCommunications,type Communication} from './communications.ts';
import {validateAgentId,validateId} from './events.ts';
import type {A2AConfig} from './config.ts';

type RecordMessage=Omit<Communication,'sequence'> & {channel:string|null};
type Chunk={sequence:number;id:string;sender:string;recipient:string;kind:string;taskId:string|null;channel:string|null;at:string|null;index:number;total:number;digest:string;text:string};
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
/** Full content is a separate, versioned passive projection, not executable journal events.
 * Every chunk is retrieved from its authenticated author. Never relay imported records.
 * Private exchanges remain owner/peer-only; only deliberately scoped records are shared. */
export class FullMessages {
 private db:DatabaseSync;
 private config:A2AConfig;
 constructor(db:DatabaseSync,config:A2AConfig){
  this.db=db;this.config=structuredClone(config);
  // The projection has its own service connection; SQLite wait policy is per
  // connection, not inherited from the task-store connection on the same file.
  db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;');
  initializeCommunications(db,config.agent_id);
  if(!(db.prepare('PRAGMA table_info(communications)').all() as {name:string}[]).some(c=>c.name==='channel'))db.exec('ALTER TABLE communications ADD COLUMN channel TEXT;');
  db.exec(`CREATE TABLE IF NOT EXISTS communication_channels(channel TEXT PRIMARY KEY);
   CREATE TABLE IF NOT EXISTS teaching_scopes(task_id TEXT PRIMARY KEY,peer TEXT NOT NULL,exchange_id TEXT NOT NULL,channel TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS full_chunks(sequence INTEGER PRIMARY KEY AUTOINCREMENT,origin TEXT NOT NULL,id TEXT NOT NULL,part INTEGER NOT NULL,payload TEXT NOT NULL,UNIQUE(origin,id,part));
   CREATE TABLE IF NOT EXISTS full_cursors(origin TEXT PRIMARY KEY,cursor INTEGER NOT NULL);`);
  if(!(db.prepare('PRAGMA table_info(teaching_scopes)').all() as {name:string}[]).some(c=>c.name==='input_id'))db.exec('ALTER TABLE teaching_scopes ADD COLUMN input_id TEXT');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='task_history'").get())db.exec("UPDATE teaching_scopes SET input_id=(SELECT id FROM task_history WHERE task_id=teaching_scopes.task_id AND kind='input' ORDER BY sequence LIMIT 1) WHERE input_id IS NULL");
  db.exec('BEGIN IMMEDIATE');try{db.exec('DELETE FROM communication_channels');for(const [id,c] of Object.entries(config.channels))if(config.backchatter_enabled&&c.members.includes(config.agent_id))db.prepare('INSERT INTO communication_channels VALUES (?)').run(id);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }
 private allowed(channel:string|null,sender:string,recipient:string,peer:string){
  if(channel===null)return sender===this.config.agent_id?recipient===peer:recipient===this.config.agent_id&&sender===peer;
  const members=this.config.channels[channel]?.members;
  return this.config.backchatter_enabled&&!!members&&members.includes(this.config.agent_id)&&members.includes(sender)&&members.includes(recipient)&&members.includes(peer)&&!!this.config.peers[peer]?.channels.includes(channel);
 }
 publish(record:Omit<RecordMessage,'sender'|'at'>){
  const full={...record,sender:this.config.agent_id,at:new Date().toISOString()};
  if(record.channel!==null&&!this.allowed(record.channel,this.config.agent_id,record.recipient,record.recipient))throw Error('Unapproved full-message channel');
  const prior=this.db.prepare('SELECT sender,recipient,kind,task_id AS taskId,text,channel FROM communications WHERE id=?').get(record.id);
  if(prior){for(const key of ['sender','recipient','kind','taskId','text','channel'] as const)if(prior[key]!==full[key])throw Error('Full-message identity conflict');return;}
  this.db.prepare('INSERT INTO communications(id,sender,recipient,kind,task_id,text,at,channel) VALUES (?,?,?,?,?,?,?,?)').run(full.id,full.sender,full.recipient,full.kind,full.taskId,full.text,full.at,full.channel);
 }
 cursor(origin:string){return (this.db.prepare('SELECT cursor FROM full_cursors WHERE origin=?').get(origin) as {cursor:number}|undefined)?.cursor??0;}
 private materialize(){
  // Uncertain outbound attempts remain durable in outbound_messages and the local
  // participant log, but are not finalized immutable exchange records yet.
  const outbound=this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='outbound_messages'").get();
  const finalized=outbound?"AND (substr(c.id,1,4)<>'out:' OR EXISTS(SELECT 1 FROM outbound_messages o WHERE c.id='out:'||o.message_id AND json_extract(o.receipt,'$.delivery')='received'))":"";
  const records=this.db.prepare(`SELECT id,sender,recipient,kind,task_id AS taskId,text,at,channel FROM communications c WHERE sender=? ${finalized} AND NOT EXISTS(SELECT 1 FROM full_chunks f WHERE f.origin=c.sender AND f.id=c.id) ORDER BY c.sequence LIMIT 100`).all(this.config.agent_id) as RecordMessage[];
  this.db.exec('BEGIN IMMEDIATE');try{
   for(const r of records){
    // Split by Unicode code points: exact reconstruction, including long multiline content.
    const chars=Array.from(r.text),parts:string[]=[];for(let i=0;i<chars.length||i===0;i+=4000)parts.push(chars.slice(i,i+4000).join(''));
    const hash=digest(r.text);for(let i=0;i<parts.length;i++){const c={id:r.id,sender:r.sender,recipient:r.recipient,kind:r.kind,taskId:r.taskId,channel:r.channel,at:r.at,index:i,total:parts.length,digest:hash,text:parts[i]};this.db.prepare('INSERT OR IGNORE INTO full_chunks(origin,id,part,payload) VALUES (?,?,?,?)').run(r.sender,r.id,i,JSON.stringify(c));}
   }this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 export(peer:string,after:number){
  if(!this.config.peers[peer]||!Number.isSafeInteger(after)||after<0)throw Error('Invalid full-message range');this.materialize();
  const rows=this.db.prepare('SELECT sequence,payload FROM full_chunks WHERE origin=? AND sequence>? ORDER BY sequence LIMIT 100').all(this.config.agent_id,after) as {sequence:number;payload:string}[];
  const chunks:Chunk[]=[];let through=after,bytes=0;
  for(const r of rows){const c={...JSON.parse(r.payload),sequence:r.sequence} as Chunk;const permitted=this.allowed(c.channel,c.sender,c.recipient,peer);const size=permitted?Buffer.byteLength(JSON.stringify(c)):0;if(bytes+size>200000)break;bytes+=size;through=r.sequence;if(permitted)chunks.push(c);}
  return {version:1,chunks,through,more:rows.length===100||through<(rows.at(-1)?.sequence??after)};
 }
 import(origin:string,input:unknown){
  validateAgentId(origin);if(origin===this.config.agent_id||!this.config.peers[origin]||!input||typeof input!=='object')throw Error('Invalid full-message origin');
  const b=input as {version:number;chunks:Chunk[];through:number;more:boolean};const before=this.cursor(origin);
  if(Object.keys(b).some(k=>!['version','chunks','through','more'].includes(k))||b.version!==1||!Array.isArray(b.chunks)||b.chunks.length>100||typeof b.more!=='boolean'||!Number.isSafeInteger(b.through)||b.through<before||Buffer.byteLength(JSON.stringify(b))>256000)throw Error('Invalid bounded full-message page');
  let previous=before;
  for(const c of b.chunks){
   if(!c||typeof c!=='object'||Object.keys(c).sort().join(',')!=='at,channel,digest,id,index,kind,recipient,sender,sequence,taskId,text,total')throw Error('Invalid full-message fields');
   validateAgentId(c.sender);validateAgentId(c.recipient);if(c.channel!==null)validateId(c.channel);if(c.taskId!==null)validateId(c.taskId);
   if(c.sender!==origin||!this.allowed(c.channel,c.sender,c.recipient,origin)||typeof c.id!=='string'||!c.id.length||c.id.length>512||typeof c.kind!=='string'||c.kind.length>64||typeof c.text!=='string'||!c.text.isWellFormed()||Array.from(c.text).length>4000||!Number.isSafeInteger(c.sequence)||c.sequence<=previous||c.sequence>b.through||!Number.isSafeInteger(c.index)||!Number.isSafeInteger(c.total)||c.index<0||c.index>=c.total||c.total>1024||!/^[a-f0-9]{64}$/.test(c.digest)||c.at!==null&&(typeof c.at!=='string'||!Number.isFinite(Date.parse(c.at))))throw Error('Invalid authenticated full-message chunk');previous=c.sequence;
  }
  this.db.exec('BEGIN IMMEDIATE');try{
   for(const c of b.chunks){
    const {sequence,...value}=c;const payload=JSON.stringify(value);const known=this.db.prepare('SELECT payload FROM full_chunks WHERE origin=? AND id=? AND part=?').get(origin,c.id,c.index) as {payload:string}|undefined;if(known&&known.payload!==payload)throw Error('Full-message identity reuse');
    this.db.prepare('INSERT OR IGNORE INTO full_chunks(origin,id,part,payload) VALUES (?,?,?,?)').run(origin,c.id,c.index,payload);
    const rows=this.db.prepare('SELECT payload FROM full_chunks WHERE origin=? AND id=? ORDER BY part').all(origin,c.id) as {payload:string}[];
    if(rows.length===c.total){const parts=rows.map(r=>JSON.parse(r.payload) as Chunk);if(parts.some((p,i)=>p.index!==i||p.total!==c.total||p.digest!==c.digest||p.channel!==c.channel||p.recipient!==c.recipient||p.kind!==c.kind||p.taskId!==c.taskId||p.at!==c.at))throw Error('Inconsistent full-message parts');const text=parts.map(p=>p.text).join('');if(digest(text)!==c.digest)throw Error('Full-message digest mismatch');
     this.db.prepare('INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at,channel) VALUES (?,?,?,?,?,?,?,?)').run('projection:'+origin+':'+c.id,origin,c.recipient,c.kind,c.taskId,text,c.at,c.channel);
    }
   }
   this.db.prepare('INSERT INTO full_cursors VALUES (?,?) ON CONFLICT(origin) DO UPDATE SET cursor=excluded.cursor').run(origin,b.through);this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
  return b.more;
 }
}
