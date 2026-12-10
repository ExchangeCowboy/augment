import type { DatabaseSync } from 'node:sqlite';
import { constants, existsSync, lstatSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RememberStore, observed, digest, type Source } from './store.ts';
import type { Entry } from '../../app/types.ts';

export const CORE_NOTICE = 'This file is maintained by your Augment. Please don’t edit it directly; tell your Augment what needs to change.';
export type View = 'core' | 'unfinished';
export type FactProfile={importance:number;relevance:number;currency:'current'|'stale'|'historical'|'unknown';support:'direct'|'inferred'|'disputed';rationale:string;scope:string;exceptions:string};
export type NoteState = 'tentative' | 'remember' | 'correction' | 'decision' | 'commitment' | 'resolved';
export type DreamWorkspace = {
  sources: string[]; interpretations: string[]; related: string[]; questions: string[];
  completed: string[]; next: string; status: 'working' | 'waiting' | 'complete';
};
const emptyWorkspace = (): DreamWorkspace => ({sources:[],interpretations:[],related:[],questions:[],completed:[],next:'',status:'working'});
const filenames = {core:'corememory.md',unfinished:'unfinished.md'} as const;
const noteStates: NoteState[] = ['tentative','remember','correction','decision','commitment','resolved'];
function safeText(value: unknown): asserts value is string {
  if(typeof value !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) throw Error('Expected text without control characters.');
  if(observed({role:'user',content:value})!==value) throw Error('Credential-like memory content denied.');
}
function viewName(view: View): View {if(!Object.hasOwn(filenames,view))throw Error('Unknown maintained memory view.');return view;}

/** Source-linked working state in the existing mainmemory database, not a retrieval store.
 * Markdown files are recoverable projections; revisions and provenance live with sources.
 */
export class MemoryStack {
  readonly store: RememberStore;
  constructor(store: RememberStore){this.store=store;}
  private get<T>(db: DatabaseSync,kind:string,id:string,fallback:T){
    const row=db.prepare('SELECT payload,revision FROM stack_state WHERE scope=? AND kind=? AND id=?').get(this.store.scope,kind,id);
    return {revision:row?Number(row.revision):0,state:row?JSON.parse(String(row.payload)) as T:fallback};
  }
  private sources(db:DatabaseSync,sources: string[]){
    if(!Array.isArray(sources)||sources.some(s=>typeof s!=='string'||!/^m-[1-9]\d*$/.test(s)))throw Error('Expected original message source IDs.');
    for(const id of sources)if(!db.prepare('SELECT 1 FROM messages WHERE scope=? AND id=?').get(this.store.scope,id))throw Error('Source missing or inaccessible: '+id);
  }
  private put<T>(db:DatabaseSync,kind:string,id:string,revision:number,state:T,sources:string[]){
    if(!Number.isSafeInteger(revision)||revision<0)throw Error('Expected a current revision.');
    this.sources(db,sources);
    const current=this.get(db,kind,id,null);
    if(current.revision!==revision)throw Error('Stale memory revision; read again before changing state.');
    const payload=JSON.stringify(state);safeText(payload);
    const next=revision+1;
    db.prepare('INSERT INTO stack_state VALUES(?,?,?,?,?) ON CONFLICT(scope,kind,id) DO UPDATE SET payload=excluded.payload,revision=excluded.revision').run(this.store.scope,kind,id,payload,next);
    db.prepare('INSERT INTO stack_revisions VALUES(?,?,?,?,?,?,?)').run(this.store.scope,kind,id,next,payload,JSON.stringify([...new Set(sources)]),new Date().toISOString());
    db.prepare('DELETE FROM stack_sources WHERE scope=? AND kind=? AND id=?').run(this.store.scope,kind,id);
    for(const source of new Set(sources))db.prepare('INSERT INTO stack_sources VALUES(?,?,?,?)').run(this.store.scope,kind,id,source);
    return {revision:next,state};
  }
  private project(view:View,content:string){
    if(this.store.scope!=='local-owner')return; // No other scope can overwrite owner foreground files.
    const folder=join(this.store.root,'memory'),file=join(folder,filenames[view]);
    if(lstatSync(folder).isSymbolicLink())throw Error('Memory projection directory must not be a symlink.');
    const rendered=(view==='core'?CORE_NOTICE+'\n\n':'# Unfinished business\n\n')+content+(content.endsWith('\n')?'':'\n');
    if(existsSync(file)){
      const stat=lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)throw Error('Memory projection must be a regular unlinked file.');
      const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
      try{if(readFileSync(fd,'utf8')===rendered)return;}finally{closeSync(fd);}
    }
    const temp=file+'.'+randomUUID()+'.tmp';
    try{writeFileSync(temp,rendered,{flag:'wx',mode:0o600});renameSync(temp,file);}finally{try{unlinkSync(temp);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  }
  read(view:View){viewName(view);return this.store.transaction(db=>{
    const value=this.get(db,'view',view,'');this.project(view,value.state);
    const sources:string[]=db.prepare('SELECT source FROM stack_sources WHERE scope=? AND kind=? AND id=? ORDER BY source').all(this.store.scope,'view',view).map(r=>String(r.source));
    const corrections=sources.flatMap(source=>db.prepare('SELECT r.id,r.target,r.source,m.content AS correction,r.reversed_by FROM relations r JOIN messages m ON m.scope=r.scope AND m.id=r.source WHERE r.scope=? AND r.target=?').all(this.store.scope,source));
    const linked=this.get(db,'link',view,null);return {revision:value.revision,content:value.state,sources,corrections,links:linked.state};
  });}
  write(view:View,revision:number,content:string,sources:string[]){viewName(view);safeText(content);
    if(content.trim()&&!sources.length)throw Error('Maintained content requires original sources.');
    const result=this.store.transaction(db=>this.put(db,'view',view,revision,content,sources));
    // Re-read under the database writer lock to publish the latest committed revision,
    // including after concurrent writes or a previous interrupted projection.
    try{this.read(view);}catch(error){throw Error(`Memory revision ${result.revision} committed, but its Markdown projection failed. Read current state before retrying. ${error instanceof Error?error.message:'Projection unavailable.'}`);}
    return {revision:result.revision,content:result.state,sources};
  }
  revisions(view:View){viewName(view);return this.store.transaction(db=>db.prepare('SELECT revision,payload,sources,recorded_at FROM stack_revisions WHERE scope=? AND kind=? AND id=? ORDER BY revision').all(this.store.scope,'view',view).map(row=>({...row,content:JSON.parse(String(row.payload)),sources:JSON.parse(String(row.sources))})));}
  finish(revision:number,state:DreamWorkspace,reviewed:string[]){
    if(!state||!['complete','waiting'].includes(state.status))throw Error('Finish must be complete or waiting.');
    // Validate the complete workspace using the ordinary checkpoint decoder before
    // entering the one commit that also acknowledges exchange coverage.
    for(const field of ['sources','interpretations','related','questions','completed'] as const){if(!Array.isArray(state[field]))throw Error('Expected workspace lists.');for(const value of state[field])safeText(value);}
    safeText(state.next);
    return this.store.transaction(db=>{this.sources(db,reviewed);const saved=this.put(db,'workspace','dream',revision,state,state.sources);if(state.status==='complete')for(const source of reviewed){const old=this.get(db,'reviewed',source,false);if(!old.state)this.put(db,'reviewed',source,old.revision,true,[source]);}return saved;});
  }
  documents(){return this.records('document');}
  links(){return this.records('link');}
  private records(kind:string){return this.store.transaction(db=>db.prepare('SELECT id,payload,revision FROM stack_state WHERE scope=? AND kind=? ORDER BY id').all(this.store.scope,kind).map(row=>({id:String(row.id),revision:Number(row.revision),...JSON.parse(String(row.payload))})));}
  document(path:string,revision:number,state:Record<string,unknown>,sources:string[]){return this.store.transaction(db=>this.put(db,'document',path,revision,state,sources));}
  publishDocument(path:string,revision:number,state:Record<string,unknown>,sources:string[],publish:()=>void){return this.store.transaction(db=>{this.sources(db,sources);if(this.get(db,'document',path,null).revision!==revision)throw Error('Stale publication intent. Read current state.');publish();return this.put(db,'document',path,revision,state,sources);});}
  link(view:View,documents:string[],facts:string[],sources:string[]){viewName(view);return this.store.transaction(db=>{
    for(const path of documents)if(!db.prepare("SELECT 1 FROM stack_state WHERE scope=? AND kind='document' AND id=?").get(this.store.scope,path))throw Error('Linked document missing.');
    for(const id of facts)if(!db.prepare('SELECT 1 FROM memory WHERE scope=? AND id=?').get(this.store.scope,id))throw Error('Linked fact missing.');
    const related=[...sources,...db.prepare("SELECT source FROM stack_sources WHERE scope=? AND kind='view' AND id=?").all(this.store.scope,view).map(r=>String(r.source))];for(const path of documents)related.push(...db.prepare("SELECT source FROM stack_sources WHERE scope=? AND kind='document' AND id=?").all(this.store.scope,path).map(r=>String(r.source)));for(const id of facts)related.push(...db.prepare('SELECT source FROM memory_sources WHERE scope=? AND memory=?').all(this.store.scope,id).map(r=>String(r.source)));const bound=[...new Set(related)];const old=this.get(db,'link',view,null);return this.put(db,'link',view,old.revision,{view,documents,facts,sources:bound},bound);
  });}
  profile(id:string,revision:number,profile:FactProfile,sources:string[]){
    for(const name of ['importance','relevance'] as const)if(typeof profile[name]!=='number'||!Number.isFinite(profile[name])||profile[name]<0||profile[name]>1)throw Error('Importance/relevance must be 0..1.');
    if(!['current','stale','historical','unknown'].includes(profile.currency)||!['direct','inferred','disputed'].includes(profile.support))throw Error('Explicit currency/support required.');
    for(const name of ['rationale','scope','exceptions'] as const)safeText(profile[name]);
    return this.store.transaction(db=>{if(!db.prepare('SELECT 1 FROM memory WHERE scope=? AND id=?').get(this.store.scope,id))throw Error('Fact missing.');const evidence=db.prepare('SELECT source FROM memory_sources WHERE scope=? AND memory=?').all(this.store.scope,id).map(row=>String(row.source));return this.put(db,'fact',id,revision,{...profile,frequency:evidence.length},[...new Set([...evidence,...sources])]);});
  }
  fact(id:string){return this.store.transaction(db=>{const fact=db.prepare('SELECT * FROM memory WHERE scope=? AND id=?').get(this.store.scope,id);if(!fact)throw Error('Fact missing.');return {...fact,id:String(fact.id),text:String(fact.text),profile:this.get<FactProfile&{frequency:number}|null>(db,'fact',id,null),sources:db.prepare('SELECT source,quote FROM memory_sources WHERE scope=? AND memory=?').all(this.store.scope,id),relations:db.prepare('SELECT memory,target,kind,status FROM tidbit_relations WHERE scope=? AND (memory=? OR target=?)').all(this.store.scope,id,id)};});}
  reconcile(target:string,replacement:string,kind:string,rationale:string,sources:string[]){
    if(!['challenge','change','exception','supersedes','related'].includes(kind)||target===replacement||!rationale.trim())throw Error('Choose distinct facts, a relationship and rationale.');safeText(rationale);
    return this.store.transaction(db=>{for(const id of [target,replacement])if(!db.prepare('SELECT 1 FROM memory WHERE scope=? AND id=?').get(this.store.scope,id))throw Error('Fact missing.');
      const evidence=db.prepare('SELECT source FROM memory_sources WHERE scope=? AND memory IN (?,?)').all(this.store.scope,target,replacement).map(row=>String(row.source));const bound=[...new Set([...sources,...evidence])];this.sources(db,bound);
      const id=digest([target,replacement,kind]),old=this.get(db,'reconciliation',id,null);
      db.prepare('INSERT OR REPLACE INTO tidbit_relations VALUES(?,?,?,?,?)').run(this.store.scope,replacement,target,kind,rationale);
      return this.put(db,'reconciliation',id,old.revision,{target,replacement,kind,rationale,sources:bound},bound);
    });
  }
  workspace(){return this.store.transaction(db=>this.get(db,'workspace','dream',emptyWorkspace()));}
  checkpoint(revision:number,state:DreamWorkspace){
    if(!state||Object.keys(state).sort().join(',')!=='completed,interpretations,next,questions,related,sources,status')throw Error('Expected complete Dream workspace state.');
    for(const field of ['sources','interpretations','related','questions','completed'] as const){if(!Array.isArray(state[field]))throw Error('Expected workspace lists.');for(const value of state[field])safeText(value);}
    safeText(state.next);if(!['working','waiting','complete'].includes(state.status))throw Error('Invalid workspace status.');
    return this.store.transaction(db=>this.put(db,'workspace','dream',revision,state,state.sources));
  }
  note(source:string,state:NoteState,text:string,id:string=randomUUID()){
    safeText(text);if(!text.trim()||!noteStates.includes(state))throw Error('Expected meaningful note text and explicit note state.');
    return this.store.transaction(db=>{const old=this.get(db,'note',id,null);if(old.revision)return {id,...old};return {id,...this.put(db,'note',id,0,{source,state,text,review:'pending Dream reconciliation'},[source])};});
  }
  /** Capture clear conversational intent, not a belief extractor. Original text
   * stays intact, including WHY/scope/exceptions. Nothing here crystallizes facts.
   */
  capture(history:readonly Entry[]){
    for(const entry of history){
      if(entry.role!=='user'||!entry.memoryId||entry.origin==='memory_review')continue;
      const text=observed(entry).trim();let state:NoteState|undefined;
      if(/^(?:please\s+)?remember\b/i.test(text)||/^I (?:want|need) you to remember\b/i.test(text))state='remember';
      else if(/^(?:actually\b|correction\s*:|that(?:'s| is) (?:wrong|not true)\b|I (?:correct|retract)\b)/i.test(text))state='correction';
      else if(!/\b(?:maybe|might|perhaps|what if|not decided|haven't decided)\b/i.test(text)){
        if(/^(?:we(?:'ve| have)? decided\b|I(?:'ve| have)? decided\b|the decision is\b|let(?:'s| us) (?:use|keep|go with)\b)/i.test(text))state='decision';
        else if(/^(?:I (?:will|commit to|promise to)\b|we (?:will|commit to)\b)/i.test(text))state='commitment';
      }
      if(!state)continue;
      let source:Source;try{source=this.store.source(entry.memoryId);}catch(error){if(error instanceof Error&&/^Source (deleted|missing or inaccessible)\./.test(error.message))continue;throw error;}
      this.note(source.id,state,source.content,digest(['intent',this.store.scope,source.id,state]));
      // Exact owner references bind without inference. Ambiguous corrections are
      // retained as pending notes; the model links affected evidence explicitly.
      if(state==='correction')for(const target of new Set(text.match(/\bm-[1-9]\d*\b/g)??[])){
        if(Number(target.slice(2))>=Number(source.id.slice(2)))continue;
        try{this.store.source(target);}catch{continue;}
        this.store.correct(target,source.id);
      }
    }
  }
  reviewNote(id:string,revision:number,status:'reviewed'|'resolved',review:string,sources:string[]){
    safeText(review);if(!review.trim()||!['reviewed','resolved'].includes(status))throw Error('Supply a meaningful review and reviewed/resolved status.');
    return this.store.transaction(db=>{const old=this.get<{source:string;state:NoteState;text:string} | null>(db,'note',id,null);if(!old.state)throw Error('Note missing or inaccessible.');return this.put(db,'note',id,revision,{...old.state,review,status},[...new Set([old.state.source,...sources])]);});
  }
  notes(sources?:readonly string[]){return this.store.transaction(db=>{
   if(sources&&!sources.length)return [];
   const filter=sources?' AND json_extract(payload,\'$.source\') IN ('+sources.map(()=>'?').join(',')+')':'';
   return db.prepare('SELECT id,payload,revision FROM stack_state WHERE scope=? AND kind=?'+filter+' ORDER BY rowid').all(this.store.scope,'note',...(sources??[])).map(row=>{
    const value=JSON.parse(String(row.payload)) as {source:string;state:NoteState;text:string;review:string;status?:'reviewed'|'resolved'};
    const source=db.prepare('SELECT id,session,position,role,content,recorded_at FROM messages WHERE scope=? AND id=?').get(this.store.scope,value.source);
    const corrections=db.prepare('SELECT r.id,r.source,m.content,r.reversed_by FROM relations r JOIN messages m ON m.scope=r.scope AND m.id=r.source WHERE r.scope=? AND r.target=?').all(this.store.scope,value.source);
    return {id:String(row.id),revision:Number(row.revision),...value,evidence:source,corrections};
  });});}
  /** Pending passes are whole user-led exchanges, never blind character fragments.
   * A caller may select fewer passes to fit its real provider context window.
   */
  pending(){return this.store.transaction(db=>{
    const rows=db.prepare("SELECT id,session,position,role,content,recorded_at FROM messages WHERE scope=? AND complete=1 AND role IN ('user','assistant') ORDER BY session,position").all(this.store.scope) as Source[];
    const passes:{id:string;session:string;sources:Source[]}[]=[];let pass:typeof passes[number]|undefined;
    for(const row of rows){if(!pass||row.session!==pass.session||row.role==='user'){pass={id:row.id,session:row.session,sources:[]};passes.push(pass);}pass.sources.push(row);}
    return passes.filter(pass=>pass.sources.some(source=>!db.prepare('SELECT 1 FROM stack_state WHERE scope=? AND kind=? AND id=?').get(this.store.scope,'reviewed',source.id)));
  });}
  acknowledge(sources:string[]){return this.store.transaction(db=>{this.sources(db,sources);for(const source of sources){const value=this.get(db,'reviewed',source,false);if(!value.state)this.put(db,'reviewed',source,value.revision,true,[source]);}return {reviewed:sources};});}
}
