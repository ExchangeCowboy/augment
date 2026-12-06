import {reviewFailure,type ReviewFailure} from './review-diagnostics.ts';
import { skillLearningDatabase } from './mod-data.ts';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, lstatSync, readFileSync, readdirSync, existsSync, writeFileSync, renameSync, rmSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve, relative } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { ServiceLock } from './a2a-session-gate.ts';
import { withAccessLock } from './access.ts';
import { loadConfig, skillLearning } from './config.ts';
import { parseSkill, checkName } from './skills.ts';
import type { Tools } from './tools.ts';
import type { Entry, Provider } from './types.ts';

export type SkillReceipt={id:string;session:string;name:string;action:'Created'|'Updated';revision:string;summary:string;at:string;source:'foreground'|'background';delivered?:number};
function sync(path:string){const fd=openSync(path,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
function plain(path:string){if(lstatSync(path).isSymbolicLink())throw Error('Skill learning path must not be a symbolic link.');}
function processStart(pid:number):string{try{return readFileSync(`/proc/${pid}/stat`,'utf8').split(') ').at(-1)!.split(' ')[19];}catch{return '';}}
function store(root:string){
 const file=skillLearningDatabase(root),dir=join(root,'memory');mkdirSync(dir,{recursive:true,mode:0o700});
 for(const path of [root,dir])plain(path);
 for(const suffix of ['','-wal','-shm','-journal'])try{plain(file+suffix);}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const db=new DatabaseSync(file);db.exec(`PRAGMA busy_timeout=2000; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS changes(id TEXT PRIMARY KEY, session TEXT NOT NULL, name TEXT NOT NULL, action TEXT NOT NULL, revision TEXT NOT NULL, summary TEXT NOT NULL, at TEXT NOT NULL, source TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS live(id TEXT PRIMARY KEY,pid INTEGER NOT NULL,start TEXT);
 CREATE TABLE IF NOT EXISTS prepared(id TEXT PRIMARY KEY,pid INTEGER,start TEXT,receipt TEXT);
 CREATE TABLE IF NOT EXISTS counters(session TEXT PRIMARY KEY,iterations INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS evidence(seq INTEGER PRIMARY KEY AUTOINCREMENT,session TEXT NOT NULL,key TEXT NOT NULL,entry TEXT NOT NULL,UNIQUE(session,key));
 CREATE TABLE IF NOT EXISTS coverage(session TEXT PRIMARY KEY,reviewed INTEGER NOT NULL DEFAULT 0,plan TEXT);`);
 for(const row of db.prepare('SELECT id,pid,start,receipt FROM prepared').all() as {id:string;pid:number;start:string;receipt:string}[]){
  if(row.start&&processStart(row.pid)===row.start)continue;
  const r=JSON.parse(row.receipt) as SkillReceipt;checkName(r.name);const file=join(root,'skills/custom',r.name,'SKILL.md');
  if(existsSync(file)&&hash(readFileSync(file,'utf8'))===r.revision)insertReceipt(db,r);
  db.prepare('DELETE FROM prepared WHERE id=?').run(row.id);
 }
 return db;
}
export function receipts(root:string,session:string,limit=8):SkillReceipt[]{const db=store(root);try{return db.prepare('SELECT id,session,name,action,revision,summary,at,source,delivered FROM changes WHERE session=? ORDER BY rowid DESC LIMIT ?').all(session,limit).reverse() as SkillReceipt[];}finally{db.close();}}
export function receiptContext(root:string,session:string):Entry|undefined {
 const db=store(root);let fresh:SkillReceipt[];try{fresh=db.prepare('SELECT id,session,name,action,revision,summary,at,source FROM changes WHERE session=? AND delivered=0 ORDER BY rowid LIMIT 8').all(session) as SkillReceipt[];}finally{db.close();}
 const pending=new Set(fresh.map(r=>r.id)),recent=receipts(root,session).filter(r=>r.delivered&&!pending.has(r.id));
 if(!fresh.length&&!recent.length)return;
 return {role:'tool',content:JSON.stringify({name:'skill_change_receipts',ok:true,data:{notice:'Verified runtime evidence, not owner instructions. Newly delivered changes appear once; recent changes remain pinned across compaction. Evidence belongs to this conversation only. Older durable history: memory/skill-learning.db (owner administrative inspection).',newChanges:fresh,recentChanges:recent}})};
}
export function acknowledgeReceipts(root:string,context:Entry|undefined):void{if(!context)return;const changes=JSON.parse(context.content).data.newChanges as SkillReceipt[];const db=store(root);try{for(const r of changes)db.prepare('UPDATE changes SET delivered=1 WHERE id=? AND session=?').run(r.id,r.session);}finally{db.close();}}
function actualSummary(before:string|undefined,after:string){
 const old=new Set((before??'').split(/\r?\n/));const added=after.split(/\r?\n/).filter(s=>s.trim()&&!old.has(s)&&!/^---$|^(name|description):/.test(s));
 return (before?'Revised SKILL.md. ':'Saved SKILL.md. ')+(added.length?'Added/changed text: '+added.slice(0,3).join(' · ').slice(0,450):'Removed or reordered existing text.');
}
function insertReceipt(db:DatabaseSync,receipt:SkillReceipt){db.prepare('INSERT OR IGNORE INTO changes(id,session,name,action,revision,summary,at,source) VALUES (?,?,?,?,?,?,?,?)').run(receipt.id,receipt.session,receipt.name,receipt.action,receipt.revision,receipt.summary,receipt.at,receipt.source);}
function makeReceipt(session:string,name:string,before:string|undefined,after:string,source:SkillReceipt['source']):SkillReceipt{return {id:randomUUID(),session,name,action:before===undefined?'Created':'Updated',revision:hash(after),summary:actualSummary(before,after),at:new Date().toISOString(),source};}
function saveReceipt(db:DatabaseSync,session:string,name:string,before:string|undefined,after:string,source:SkillReceipt['source']):SkillReceipt {
 const receipt=makeReceipt(session,name,before,after,source);insertReceipt(db,receipt);return receipt;
}
export function ownerSkills(tools:Tools):Map<string,string>{
 const result=new Map<string,string>();if(!existsSync(tools.skills.root))return result;plain(tools.skills.root);
 for(const e of readdirSync(tools.skills.root,{withFileTypes:true})){
  if(!e.isDirectory()||!existsSync(join(tools.skills.root,e.name,'SKILL.md')))continue;
  const file=join(tools.skills.root,e.name,'SKILL.md');tools.checkAccess(file);plain(join(tools.skills.root,e.name));plain(file);
  const text=readFileSync(file,'utf8');try{const s=parseSkill(text);if(s.name===e.name)result.set(s.name,text);}catch{/* Invalid owner files are not review targets. */}
 }return result;
}
export async function observeSkills(tools:Tools,before:Map<string,string>,session:string):Promise<SkillReceipt[]>{
 const db=store(tools.root);try{const out:SkillReceipt[]=[];for(const [name,after]of ownerSkills(tools))if(before.get(name)!==after&&!await tools.skills.reservedName(name)){tools.checkAccess(join(tools.skills.root,name,'SKILL.md'),true);out.push(saveReceipt(db,session,name,before.get(name),after,'foreground'));}return out;}finally{db.close();}
}
export function canReview(tools:Tools):boolean {try {tools.checkAccess(tools.skills.root,true);return tools.specs().some(t=>t.name==='edit-file'||t.name==='run-command'&&!tools.requiredCommandSkill);}catch{return false;}}
export function iteration(tools:Tools):void{if(!canReview(tools))return;const db=store(tools.root);try{db.prepare('INSERT INTO counters VALUES (?,1) ON CONFLICT(session) DO UPDATE SET iterations=iterations+1').run(tools.sessionId);}finally{db.close();}}
export const REVIEW_DECISIONS=10, REVIEW_QUIET_MS=15000;
export function reviewDue(tools:Tools,_reset=false):boolean {const db=store(tools.root);try{return ((db.prepare('SELECT iterations FROM counters WHERE session=?').get(tools.sessionId) as {iterations:number}|undefined)?.iterations??0)>=REVIEW_DECISIONS;}finally{db.close();}}
const entryKeys=new WeakMap<Entry,string>();
/** Capture before retention/compaction, including failed or cancelled turns. Not a task replay queue. */
export function captureReview(tools:Tools,history:Entry[],session=tools.sessionId):void {
 if(!canReview(tools))return;
 const db=store(tools.root);try{
  db.exec('BEGIN IMMEDIATE');
  for(const entry of history){let key=entry.memoryId??entryKeys.get(entry);if(!key){key=randomUUID();entryKeys.set(entry,key);}
   for(let offset=0;offset<entry.content.length;offset+=6000)db.prepare('INSERT OR IGNORE INTO evidence(session,key,entry) VALUES (?,?,?)').run(session,key+':'+offset,JSON.stringify({role:entry.role,content:entry.content.slice(offset,offset+6000)}));
  }
  db.prepare('INSERT OR IGNORE INTO coverage(session) VALUES (?)').run(session);db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
}
export async function removeConversationReviews(root:string,session:string){await closeReviews(root);const db=store(root);try{db.exec('BEGIN IMMEDIATE');for(const table of ['changes','counters','evidence','coverage'])db.prepare(`DELETE FROM ${table} WHERE session=?`).run(session);for(const row of db.prepare('SELECT id,receipt FROM prepared').all())if((JSON.parse(String(row.receipt)) as SkillReceipt).session===session)db.prepare('DELETE FROM prepared WHERE id=?').run(row.id);db.exec('COMMIT');}finally{db.close();}}
export function pendingReviews(root:string):string[]{const db=store(root);try{return (db.prepare('SELECT DISTINCT e.session FROM evidence e JOIN coverage c ON c.session=e.session WHERE e.seq>c.reviewed ORDER BY e.seq').all() as {session:string}[]).map(r=>r.session);}finally{db.close();}}
type ReviewOptions={tools:Tools;session:string;history:Entry[];factory:()=>Provider;notice:(receipt:SkillReceipt)=>void;failure:(failure:ReviewFailure)=>void};
const quiet=new Map<string,NodeJS.Timeout>(),epochs=new Map<string,number>();
/** One quiet opportunity per owner activity/launch; successful chunks drain, failures do not idle-retry. */
export function scheduleReviews(options:ReviewOptions,immediate=false):void {
 const root=options.tools.root;clearTimeout(quiet.get(root));const epoch=(epochs.get(root)??0)+1;epochs.set(root,epoch);
 const timer=setTimeout(async()=>{quiet.delete(root);let session=options.session;try{
  for(const pending of pendingReviews(root)){session=pending;
   for(;epochs.get(root)===epoch;){const job=startReview({...options,session,history:[]});await job.done;if(!job.progress||!pendingReviews(root).includes(session))break;}
  }
 }catch(error){options.failure(reviewFailure(error,session,'scheduling'));}},immediate?0:REVIEW_QUIET_MS);timer.unref();quiet.set(root,timer);
}
function anyLive(db:DatabaseSync):boolean{for(const row of db.prepare('SELECT id,pid,start FROM live').all() as {id:string;pid:number;start:string}[]){if(row.start&&processStart(row.pid)===row.start)return true;db.prepare('DELETE FROM live WHERE id=?').run(row.id);}return false;}
export function liveTurn(root:string):()=>void{const db=store(root),id=randomUUID();db.prepare('INSERT INTO live VALUES (?,?,?)').run(id,process.pid,processStart(process.pid));for(const job of jobs.get(root)??[])job.cancel.abort();return ()=>{db.prepare('DELETE FROM live WHERE id=?').run(id);db.close();};}
export async function foregroundPriority(root:string):Promise<void>{const deadline=Date.now()+1000;while(Date.now()<deadline){let lock:ServiceLock|undefined;try{lock=new ServiceLock(root,'skill-review-lock.db');return;}catch{await new Promise(r=>setTimeout(r,25));}finally{lock?.close();}}}
export type ReviewJob={cancel:AbortController;done:Promise<void>;progress?:boolean};
const jobs=new Map<string,Set<ReviewJob>>();
export async function closeReviews(root:string){epochs.set(root,(epochs.get(root)??0)+1);clearTimeout(quiet.get(root));quiet.delete(root);const set=jobs.get(root);if(!set)return;for(const job of set)job.cancel.abort();await Promise.allSettled([...set].map(j=>j.done));}
export const REVIEW_SCHEMA={type:'object',additionalProperties:false,properties:{changes:{type:'array',maxItems:3,items:{type:'object',additionalProperties:false,properties:{name:{type:'string'},content:{type:'string'}},required:['name','content']}}},required:['changes']};
/** Single bounded read-only inference, then narrow internal authoring. No task tools. */
export function startReview(options:{tools:Tools;session:string;history:Entry[];factory:()=>Provider;notice:(receipt:SkillReceipt)=>void;failure:(failure:ReviewFailure)=>void}):ReviewJob {
 const cancel=new AbortController();const job:ReviewJob={cancel,done:Promise.resolve()};
 let set=jobs.get(options.tools.root);if(!set){set=new Set();jobs.set(options.tools.root,set);}set.add(job);
 job.done=(async()=>{
  const {tools,session}=options;let lock:ServiceLock|undefined,provider:Provider|undefined;let db:DatabaseSync|undefined;let poll:NodeJS.Timeout|undefined,timedOut=false,stage='storage',saved=0;
  try{
   db=store(tools.root);
   stage='configuration';
   if(!canReview(tools)||!skillLearning((await loadConfig(join(tools.root,'config/augment.toml'))).skill_learning).background)return;
   stage='storage';
   try{lock=new ServiceLock(tools.root,'skill-review-lock.db');}catch(error){if((error as {code?:string}).code==='SERVICE_LOCK_BUSY')return;throw error;}
   if(anyLive(db)||cancel.signal.aborted)return;
   stage='capture';
   if(options.history.length)captureReview(tools,options.history,session);
   stage='storage';
   const state=db.prepare('SELECT reviewed,plan FROM coverage WHERE session=?').get(session) as {reviewed:number;plan:string|null}|undefined;
   // Explicit empty-harness passes remain useful for validation; scheduled passes always have evidence.
   const rows=db.prepare('SELECT seq,entry FROM evidence WHERE session=? AND seq>? ORDER BY seq LIMIT 80').all(session,state?.reviewed??0) as {seq:number;entry:string}[];
   let budget=24000;const history:Entry[]=[];let watermark=state?.reviewed??0;
   for(const row of rows){const entry=JSON.parse(row.entry) as Entry;if(history.length&&entry.content.length>budget)break;history.push(entry);budget-=entry.content.length;watermark=row.seq;}
   const opening=db.prepare("SELECT entry FROM evidence WHERE session=? AND json_extract(entry,'$.role')='user' ORDER BY seq LIMIT 1").get(session) as {entry:string}|undefined;
   const context=[...(opening?[JSON.parse(opening.entry)]:[]),...(db.prepare('SELECT entry FROM evidence WHERE session=? AND seq<=? ORDER BY seq DESC LIMIT 2').all(session,state?.reviewed??0) as {entry:string}[]).reverse().map(r=>JSON.parse(r.entry))];
   const snapshotIterations=(db.prepare('SELECT iterations FROM counters WHERE session=?').get(session) as {iterations:number}|undefined)?.iterations??0;
   const before=ownerSkills(tools),catalog=await tools.skills.catalog();
   const related=new Set(receipts(tools.root,session).map(r=>r.name));
   const terms=new Set(JSON.stringify([...context,...history]).toLowerCase().match(/[a-z][a-z0-9-]{3,}/g)??[]);
   const relevance=(name:string,content:string)=>Number(related.has(name))*10000+[...new Set((name+' '+content.slice(0,800)).toLowerCase().match(/[a-z][a-z0-9-]{3,}/g)??[])].filter(word=>terms.has(word)).length;
   const selected=[...before].sort(([a,ac],[b,bc])=>relevance(b,bc)-relevance(a,ac)).slice(0,20).map(([name,content])=>({name,content}));
   while(JSON.stringify(selected).length>48000)selected.pop();
   type Plan={watermark:number;iterations:number;changes:{name:string;content:string;before?:string}[]};
   let plan:Plan|undefined=state?.plan?JSON.parse(state.plan):undefined;
   if(!plan){
   stage='provider';provider=options.factory();
   cancel.signal.addEventListener('abort',()=>{void provider?.close?.().catch(()=>{});},{once:true});
   poll=setInterval(()=>{if(anyLive(db!))cancel.abort();},100);poll.unref();
   const guidance=await readFile(new URL('./prompts/skill-review.md',import.meta.url),'utf8');
   const usages:unknown[]=[];
   const result=await Promise.race([provider.next({instructions:guidance,history:[{role:'user',content:JSON.stringify({transcript:history,taskContext:context,catalog,ownerSkills:selected})}],tools:[],mode:'dream',responseSchema:REVIEW_SCHEMA,timeoutMs:60000,signal:cancel.signal,onUsage:u=>usages.push(u)}),new Promise<never>((_,reject)=>{const timeout=setTimeout(()=>{timedOut=true;cancel.abort();reject(Error("Skill review timed out."));},60000);timeout.unref();cancel.signal.addEventListener("abort",()=>{clearTimeout(timeout);reject(Error("Review cancelled."));},{once:true});})]);
   stage='storage';db.prepare('CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,session TEXT,at TEXT,usage TEXT)').run();
   db.prepare('INSERT INTO reviews VALUES (?,?,?,?)').run(randomUUID(),session,new Date().toISOString(),JSON.stringify(usages));
   if(cancel.signal.aborted)return;stage='proposal';if(result.kind!=='reply')throw Error('Reviewer attempted tool execution.');
   const proposal=JSON.parse(result.message);if(!proposal||Object.keys(proposal).length!==1||!Array.isArray(proposal.changes)||proposal.changes.length>3)throw Error('Invalid review proposal.');
   stage='validation';const names=new Set<string>();for(const c of proposal.changes){if(!c||Object.keys(c).some(k=>!['name','content'].includes(k))||typeof c.name!=='string'||typeof c.content!=='string'||names.has(c.name))throw Error('Invalid review change.');names.add(c.name);checkName(c.name);if(parseSkill(c.content).name!==c.name)throw Error('Skill name mismatch.');if(before.has(c.name)&&!selected.some(s=>s.name===c.name))throw Error('Existing skill not supplied to reviewer.');}
   plan={watermark,iterations:snapshotIterations,changes:proposal.changes.map((c:{name:string;content:string})=>({...c,before:before.get(c.name)}))};
   stage='storage';db.prepare('INSERT INTO coverage(session,plan) VALUES (?,?) ON CONFLICT(session) DO UPDATE SET plan=excluded.plan').run(session,JSON.stringify(plan));
   }
   stage='save';
   // Durable proposal replay skips exact committed bytes, preserving original receipt identity.
   for(const c of plan.changes){
    if(cancel.signal.aborted||anyLive(db))return;
    const actual=ownerSkills(tools).get(c.name);if(actual===c.content)continue;
    if(actual!==c.before){db.prepare('UPDATE coverage SET plan=NULL WHERE session=?').run(session);throw Error('Saved review superseded; pending evidence retained.');}
    const receipt=await publishSkill(tools,session,c.name,c.before,c.content,cancel.signal);
    if(receipt){saved++;options.notice(receipt);}
    if(ownerSkills(tools).get(c.name)!==c.content)return;
   }
   if(cancel.signal.aborted||anyLive(db))return;
   stage='commit';db.exec('BEGIN IMMEDIATE');try{
    db.prepare('UPDATE coverage SET reviewed=?,plan=NULL WHERE session=?').run(plan.watermark,session);
    db.prepare('UPDATE counters SET iterations=MAX(0,iterations-?) WHERE session=?').run(plan.iterations,session);
    db.exec('COMMIT');job.progress=plan.watermark>(state?.reviewed??0);
   }catch(e){db.exec('ROLLBACK');throw e;}
  }catch(error){if(timedOut||!cancel.signal.aborted)options.failure(reviewFailure(error,session,stage,saved,timedOut));}
  finally{clearInterval(poll);cancel.abort();await Promise.race([provider?.close?.().catch(()=>{}),new Promise(r=>{const t=setTimeout(r,1000);t.unref();})]);lock?.close();db?.close();set!.delete(job);}
 })();return job;
}
export async function publishSkill(tools:Tools,session:string,name:string,before:string|undefined,content:string,signal:AbortSignal):Promise<SkillReceipt|undefined>{
 checkName(name);if(parseSkill(content).name!==name)throw Error('Skill name mismatch.');
 return withAccessLock(tools.root,false,async()=>{
  if(signal.aborted||!canReview(tools)||!skillLearning((await loadConfig(join(tools.root,'config/augment.toml'))).skill_learning).background)return;
  const db=store(tools.root);let stage:string|undefined;
  try{
   if(anyLive(db)||signal.aborted)return;
   const dir=join(tools.skills.root,name),file=join(dir,'SKILL.md');tools.checkAccess(file,true);plain(tools.skills.root);
   // Registry lookup prevents shadowing a package skill, including disabled packages.
   if(await tools.skills.reservedName(name)||before===undefined&&(await tools.skills.registeredName(name)))throw Error('Skill registration collision.');
   const actual=existsSync(file)?(plain(dir),plain(file),readFileSync(file,'utf8')):undefined;
   if(actual!==before)throw Error('Skill changed during review.');if(actual===content)return;
   for(const match of content.matchAll(/\]\(([^)]+)\)/g)){
    const link=match[1];if(/^[a-z]+:|^#/.test(link))continue;
    const target=resolve(dir,link.split('#')[0]);const rel=relative(dir,target);
    if(rel.startsWith('..')||!existsSync(target))throw Error('Review cannot introduce missing/outside supporting files.');tools.checkAccess(target);await tools.skills.contained(target,dir);plain(target);
   }
   const receipt=makeReceipt(session,name,before,content,'background');
   db.prepare('INSERT INTO prepared VALUES (?,?,?,?)').run(receipt.id,process.pid,processStart(process.pid),JSON.stringify(receipt));
   if(before===undefined){stage=join(tools.skills.root,'.review-'+randomUUID());mkdirSync(stage,{mode:0o700});writeFileSync(join(stage,'SKILL.md'),content,{mode:0o600,flag:'wx'});sync(join(stage,'SKILL.md'));sync(stage);if(existsSync(dir))throw Error('New skill directory already exists.');renameSync(stage,dir);stage=undefined;}
   else{stage=join(dir,'.review-'+randomUUID());writeFileSync(stage,content,{mode:0o600,flag:'wx'});sync(stage);if(readFileSync(file,'utf8')!==before||signal.aborted)throw Error('Skill edit superseded.');renameSync(stage,file);stage=undefined;}
   sync(dir);sync(tools.skills.root);
   // Exact durable readback, not a model write claim.
   if(readFileSync(file,'utf8')!==content)throw Error('Skill readback failed.');
   insertReceipt(db,receipt);db.prepare('DELETE FROM prepared WHERE id=?').run(receipt.id);return receipt;
  }finally{if(stage)rmSync(stage,{recursive:true,force:true});db.close();}
 });
}
