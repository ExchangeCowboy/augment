import {modDataDirectory} from "../../../../app/mod-data.ts";
import { DatabaseSync } from "node:sqlite";
import {initializeCommunications,recordCommunication,communicationID} from "./communications.ts";
import { mkdirSync, openSync, closeSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { TaskState } from "@a2a-js/sdk";
import type { Entry } from "../../../../app/types.ts";
import { validateAgentId, validateId, validateEvent, shouldEnqueue, type ChannelEvent } from "./events.ts";

export type State = Exclude<keyof typeof TaskState, "TASK_STATE_UNSPECIFIED" | "UNRECOGNIZED">;
export interface DurableTask {
  id: string; contextId: string; owner: string; state: State; cancelRequested: boolean;
  reconciliation: "clear" | "uncertain"; evidence: string;
}
export interface DurableContext {
  id: string; owner: string; correlationId: string; hops: number; ancestors: string[]; responseRequests: number;
}
export interface Admission { task: DurableTask; receipt: ChannelEvent; duplicate: boolean }
export type TaskEntry = Entry & {id:string;kind:"input"|"response"|"decision"|"evidence"};
interface TaskRow { id: string; context_id: string; owner: string; state: State; cancel_requested: number; reconciliation: "clear" | "uncertain"; evidence: string }
interface ContextRow { id: string; owner: string; correlation_id: string; hops: number; ancestors: string; response_requests: number }
const terminal = new Set<State>(["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"]);
const interrupted = new Set<State>(["TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"]);
const transitions: Record<State, readonly State[]> = {
  TASK_STATE_SUBMITTED: ["TASK_STATE_WORKING", "TASK_STATE_REJECTED", "TASK_STATE_FAILED"],
  TASK_STATE_WORKING: ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"],
  TASK_STATE_INPUT_REQUIRED: ["TASK_STATE_WORKING", "TASK_STATE_FAILED"],
  TASK_STATE_AUTH_REQUIRED: ["TASK_STATE_WORKING", "TASK_STATE_FAILED"],
  TASK_STATE_COMPLETED: [], TASK_STATE_FAILED: [], TASK_STATE_CANCELED: [], TASK_STATE_REJECTED: [],
};
function canonical(event: ChannelEvent): string {
  return JSON.stringify(Object.fromEntries(Object.entries(event).sort(([a], [b]) => a.localeCompare(b))));
}
function taskView(r: TaskRow): DurableTask {
  return { id: r.id, contextId: r.context_id, owner: r.owner, state: r.state,
    cancelRequested: !!r.cancel_requested, reconciliation: r.reconciliation, evidence: r.evidence };
}

/** Local service-owned repository. Peer APIs always take an authenticated peer ID.
 * Worker/admin methods are NOT network operations; never expose them to caller JSON.
 * Explicit recovery requires the future service's exclusive writer/startup lock.
 */
export class A2AStore {
  private db: DatabaseSync;
  private localAgentId: string;
  private transactionDepth = 0;
  constructor(root: string, localAgentId: string) {
    validateAgentId(localAgentId); this.localAgentId = localAgentId;
    const memory = modDataDirectory(root,"a2a"); mkdirSync(memory, { recursive: true, mode: 0o700 });
    if (lstatSync(memory).isSymbolicLink()) throw new Error("A2A memory must not be a symlink");
    const path = join(memory, "a2a.db");
    try { closeSync(openSync(path, "wx", 0o600)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) throw new Error("Invalid A2A database path");
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
      const version = Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
      if (version !== 0 && version !== 1) throw new Error("Unsupported A2A database version");
      this.transaction(() => {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS correlations (id TEXT PRIMARY KEY, response_requests INTEGER NOT NULL DEFAULT 0 CHECK(response_requests BETWEEN 0 AND 8));
          CREATE TABLE IF NOT EXISTS contexts (id TEXT PRIMARY KEY, owner TEXT NOT NULL, correlation_id TEXT NOT NULL REFERENCES correlations(id), hops INTEGER NOT NULL CHECK(hops BETWEEN 0 AND 4), ancestors TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, context_id TEXT NOT NULL REFERENCES contexts(id), owner TEXT NOT NULL, state TEXT NOT NULL,
            cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK(cancel_requested IN (0,1)), reconciliation TEXT NOT NULL DEFAULT 'clear' CHECK(reconciliation IN ('clear','uncertain')), evidence TEXT NOT NULL DEFAULT '');
          CREATE TABLE IF NOT EXISTS messages (message_id TEXT PRIMARY KEY, origin TEXT NOT NULL, sequence INTEGER NOT NULL, payload TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id), receipt TEXT NOT NULL, UNIQUE(origin,sequence));
          CREATE TABLE IF NOT EXISTS sequences (origin TEXT PRIMARY KEY, value INTEGER NOT NULL CHECK(value > 0));
          CREATE TABLE IF NOT EXISTS outbox (cursor INTEGER PRIMARY KEY AUTOINCREMENT, message_id TEXT NOT NULL UNIQUE, event TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS standard_messages (id TEXT PRIMARY KEY, owner TEXT NOT NULL, task_id TEXT NOT NULL REFERENCES tasks(id), payload TEXT NOT NULL, text TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS task_results (task_id TEXT PRIMARY KEY REFERENCES tasks(id), text TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS task_history (sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,task_id TEXT NOT NULL REFERENCES tasks(id),role TEXT NOT NULL,kind TEXT NOT NULL,content TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS shared_messages (id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), event TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS shared_contexts (owner TEXT NOT NULL, conversation TEXT NOT NULL, context_id TEXT NOT NULL REFERENCES contexts(id), PRIMARY KEY(owner,conversation));
          PRAGMA user_version=1;
        `);
        this.db.prepare("INSERT OR IGNORE INTO metadata VALUES ('local_agent_id', ?)").run(localAgentId);
        if ((this.db.prepare("SELECT value FROM metadata WHERE key='local_agent_id'").get() as { value: string }).value !== localAgentId) throw new Error("A2A database identity mismatch");
        if(!this.db.prepare("SELECT 1 FROM metadata WHERE key='exchange_history_seeded'").get()){
          // Legacy stores retain inputs and the latest result only. Lost older
          // responses/tool evidence cannot be reconstructed or claimed recovered.
          this.db.exec("INSERT OR IGNORE INTO task_history(id,task_id,role,kind,content) SELECT id,task_id,'user','input',text FROM standard_messages ORDER BY rowid;");
          for(const row of this.db.prepare("SELECT task_id,text FROM task_results ORDER BY rowid").all() as {task_id:string;text:string}[])this.appendHistory(row.task_id,{role:"assistant",content:row.text},"response");
          this.db.prepare("INSERT INTO metadata VALUES ('exchange_history_seeded','1')").run();
        }
      });
      initializeCommunications(this.db,localAgentId);
    } catch (error) { this.db.close(); throw error; }
  }
  close(): void { this.db.close(); }
  /** Native transport capture only; never exposes owner memory or sends to observers. */
  recordWire(peer:string,kind:string,taskId:string|null,text:string):void{validateAgentId(peer);if(taskId)this.get(peer,taskId);recordCommunication(this.db,{id:'wire:'+communicationID([peer,kind,taskId,text]),sender:this.localAgentId,recipient:peer,kind,taskId,text});}
  private transaction<T>(body: () => T): T {
    const savepoint = "s" + randomUUID().replaceAll("-", "");
    // Acquire the writer before any read: an outbound CLI commit must not turn
    // a deferred inbound snapshot into SQLITE_BUSY_SNAPSHOT during admission.
    const outer = this.transactionDepth === 0;
    this.db.exec(outer ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
    this.transactionDepth++;
    try { const value = body(); this.db.exec(outer ? "COMMIT" : `RELEASE ${savepoint}`); return value; }
    catch (error) { this.db.exec(outer ? "ROLLBACK" : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`); throw error; }
    finally { this.transactionDepth--; }
  }
  /** Standard wire admission and its private payload commit in the same transaction.
   * A standard peer does not implicitly publish its detailed message to a channel. */
  admitStandard(peer:string,input:{id:string;text:string;contextId?:string;taskId?:string;publicEvent?:ChannelEvent;publicText?:string}):DurableTask {
    validateAgentId(peer);validateId(input.id);
    if(typeof input.text!=="string"||!input.text.trim()||Buffer.byteLength(input.text)>64000)throw new Error("Invalid bounded task text");
    if(input.publicText!==undefined&&(!input.publicEvent||typeof input.publicText!=="string"||!input.publicText.isWellFormed()||Buffer.byteLength(input.publicText)>64000))throw Error("Invalid channel message text");
    const payload=JSON.stringify([input.text,input.contextId??"",input.taskId??"",input.publicEvent?canonical(input.publicEvent):"",...(input.publicText!==undefined?[input.publicText]:[])]);
    return this.transaction(()=>{
      const known=this.db.prepare("SELECT * FROM standard_messages WHERE id=?").get(input.id) as {owner:string;task_id:string;payload:string}|undefined;
      if(known){if(known.owner!==peer||known.payload!==payload)throw new Error("Message ID reuse");return this.get(peer,known.task_id);}
      const queued=this.db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE state IN ('TASK_STATE_SUBMITTED','TASK_STATE_WORKING')").get() as {n:number};
      if(queued.n>=100)throw new Error("Queue full");
      let contextId=input.contextId;
      if(input.taskId){const task=this.get(peer,input.taskId);if(contextId&&contextId!==task.contextId)throw new Error("Context mismatch");contextId=task.contextId;}
      if(input.publicEvent){
        const e=validateEvent(input.publicEvent,{authenticatedPeerId:peer,localAgentId:this.localAgentId,route:"direct"});
        if(e.message_id!==input.id||!shouldEnqueue(e,{authenticatedPeerId:peer,localAgentId:this.localAgentId,route:"direct"}))throw new Error("Invalid shared assignment");
        const conflicting=this.db.prepare("SELECT event FROM shared_messages WHERE json_extract(event,'$.origin_agent_id')=? AND json_extract(event,'$.origin_sequence')=?").get(peer,e.origin_sequence) as {event:string}|undefined;
        if(conflicting)throw new Error("Shared origin sequence reuse");
        const linked=this.db.prepare("SELECT context_id FROM shared_contexts WHERE owner=? AND conversation=?").get(peer,e.conversation_id) as {context_id:string}|undefined;
        if(linked){if(contextId&&contextId!==linked.context_id)throw new Error("Shared correlation mismatch");contextId=linked.context_id;}
      }
      if(contextId)this.context(peer,contextId);
      else {contextId=`ctx-${randomUUID()}`;this.openContext(peer,contextId);}
      if(input.publicEvent)this.db.prepare("INSERT OR IGNORE INTO shared_contexts VALUES (?,?,?)").run(peer,input.publicEvent.conversation_id,contextId);
      const seq=this.db.prepare("SELECT COALESCE(MAX(sequence),0)+1 AS n FROM messages WHERE origin=?").get(peer) as {n:number};
      const task=this.admit(peer,{version:1,channel_id:"private-direct",message_id:input.id,origin_agent_id:peer,origin_sequence:seq.n,sender_agent_id:peer,recipient_agent_id:this.localAgentId,conversation_id:contextId,...(input.taskId?{task_id:input.taskId}:{}),kind:"request",response_required:true,text:`@${this.localAgentId} Private direct assignment.`,occurred_at:new Date().toISOString()}).task;
      this.db.prepare("INSERT INTO standard_messages VALUES (?,?,?,?,?)").run(input.id,peer,task.id,payload,input.text);
      this.appendHistory(task.id,{role:"user",content:input.text},"input",input.id);
      if(input.publicEvent){
       this.db.prepare("INSERT INTO shared_messages VALUES (?,?,?)").run(input.id,task.id,JSON.stringify(input.publicEvent));
       if(input.publicText!==undefined)this.db.prepare("INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at,channel) VALUES (?,?,?,?,?,?,?,?)").run("channel-request:"+input.id,peer,this.localAgentId,"request",task.id,input.publicText,input.publicEvent.occurred_at,input.publicEvent.channel_id);
      }
      return task;
    });
  }
  taskMessages(peer:string,id:string):{id:string;text:string}[] {
    this.get(peer,id);return this.db.prepare("SELECT id,text FROM standard_messages WHERE task_id=? ORDER BY rowid").all(id) as {id:string;text:string}[];
  }
  result(peer:string,id:string):string|undefined {this.get(peer,id);return (this.db.prepare("SELECT text FROM task_results WHERE task_id=?").get(id) as {text:string}|undefined)?.text;}
  private appendHistory(id:string,entry:Entry,kind:TaskEntry["kind"],messageId:string=randomUUID()):void {
    this.db.prepare("INSERT INTO task_history(id,task_id,role,kind,content) VALUES (?,?,?,?,?)").run(messageId,id,entry.role,kind,entry.content);
  }
  /** Service-only recording; this is evidence, never an instruction to replay. */
  recordDecision(id:string,entry:Entry):void {
    const task=this.task(id);if(task.state!=="TASK_STATE_WORKING"||task.reconciliation!=="clear")throw new Error("Task is not executing");
    if(!["assistant","tool"].includes(entry.role)||typeof entry.content!=="string"||Buffer.byteLength(entry.content)>128000)throw new Error("Invalid task evidence");
    this.appendHistory(id,entry,entry.role==="tool"?"evidence":"decision");
  }
  taskHistory(peer:string,id:string,conversationOnly=false,limit=64):TaskEntry[] {
    this.get(peer,id);if(!Number.isSafeInteger(limit)||limit<1||limit>64)throw new Error("Invalid history limit");
    const rows=this.db.prepare("SELECT id,role,kind,content FROM task_history WHERE task_id=? AND (?=0 OR kind IN ('input','response')) ORDER BY sequence DESC LIMIT ?").all(id,Number(conversationOnly),limit) as unknown as TaskEntry[];
    let bytes=0;const bounded:TaskEntry[]=[];for(const row of rows){const size=Buffer.byteLength(row.content);if(bytes+size>256000)break;bytes+=size;bounded.push(row);}return bounded.reverse();
  }
  sharedEvent(peer:string,id:string):ChannelEvent|undefined {this.get(peer,id);const row=this.db.prepare("SELECT event FROM shared_messages WHERE task_id=? ORDER BY rowid DESC LIMIT 1").get(id) as {event:string}|undefined;return row?JSON.parse(row.event):undefined;}
  finish(id:string,state:State,text:string):DurableTask {
    if(typeof text!=="string"||Buffer.byteLength(text)>64000)throw new Error("Result exceeds bound");
    return this.transaction(()=>{const task=state==="TASK_STATE_CANCELED"?this.confirmCanceled(id):this.transition(id,state);this.db.prepare("INSERT OR REPLACE INTO task_results VALUES (?,?)").run(id,text);this.appendHistory(id,{role:"assistant",content:text},"response");return task;});
  }
  private task(id: string): TaskRow {
    validateId(id); const r = this.db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as unknown as TaskRow | undefined;
    if (!r) throw new Error("Task not found"); return r;
  }
  get(peer: string, id: string): DurableTask {
    validateAgentId(peer); const r = this.task(id); if (r.owner !== peer) throw new Error("Task not found"); return taskView(r);
  }
  list(peer: string): DurableTask[] {
    validateAgentId(peer); return (this.db.prepare("SELECT * FROM tasks WHERE owner=? ORDER BY rowid").all(peer) as unknown as TaskRow[]).map(taskView);
  }
  page(peer:string,offset:number,limit:number,context="",state=""):{tasks:DurableTask[];total:number} {
    validateAgentId(peer);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Invalid task page");
    const where="owner=? AND (?='' OR context_id=?) AND (?='' OR state=?)";
    const args=[peer,context,context,state,state];
    const total=(this.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${where}`).get(...args) as {n:number}).n;
    const tasks=(this.db.prepare(`SELECT * FROM tasks WHERE ${where} ORDER BY rowid LIMIT ? OFFSET ?`).all(...args,limit,offset) as unknown as TaskRow[]).map(taskView);
    return {tasks,total};
  }
  context(peer: string, id: string): DurableContext {
    validateAgentId(peer); validateId(id);
    const r = this.db.prepare("SELECT c.*, r.response_requests FROM contexts c JOIN correlations r ON r.id=c.correlation_id WHERE c.id=? AND c.owner=?").get(id, peer) as unknown as ContextRow | undefined;
    if (!r) throw new Error("Context not found");
    return { id: r.id, owner: r.owner, correlationId: r.correlation_id, hops: r.hops, ancestors: JSON.parse(r.ancestors), responseRequests: r.response_requests };
  }
  /** Trusted handler only: explicit new root, not automatic fallback for unknown child IDs. */
  openContext(peer: string, id: string): DurableContext {
    validateAgentId(peer); validateId(id);
    return this.transaction(() => {
      if (this.db.prepare("SELECT id FROM contexts WHERE id=?").get(id)) return this.context(peer, id);
      const correlation = randomUUID();
      this.db.prepare("INSERT INTO correlations(id) VALUES (?)").run(correlation);
      this.db.prepare("INSERT INTO contexts VALUES (?,?,?,0,?)").run(id, peer, correlation, JSON.stringify([peer, this.localAgentId]));
      return this.context(peer, id);
    });
  }
  /** Trusted delegation boundary: parent ownership and graph budgets are inherited durably. */
  childContext(peer: string, parentTaskId: string, id: string, targetAgentId: string): DurableContext {
    validateId(id); validateAgentId(targetAgentId);
    return this.transaction(() => {
      const parent = this.get(peer, parentTaskId); const context = this.context(peer, parent.contextId);
      if (terminal.has(parent.state) || parent.reconciliation !== "clear") throw new Error("Parent is not delegatable");
      if (context.ancestors.includes(targetAgentId)) throw new Error("Ancestor call cycle");
      if (context.hops >= 4) throw new Error("Delegation hop budget exhausted");
      this.db.prepare("INSERT INTO contexts VALUES (?,?,?,?,?)").run(id, peer, context.correlationId, context.hops + 1, JSON.stringify([...context.ancestors, targetAgentId]));
      return this.context(peer, id);
    });
  }
  /** Direct ingress only. Observation handlers must use the later journal, not this API. */
  admit(peer: string, input: unknown): Admission {
    const authority = { authenticatedPeerId: peer, localAgentId: this.localAgentId, route: "direct" as const };
    const event = validateEvent(input, authority);
    if (!shouldEnqueue(event, authority)) throw new Error("Event not actionable");
    const payload = canonical(event);
    return this.transaction(() => {
      const known = this.db.prepare("SELECT * FROM messages WHERE message_id=?").get(event.message_id) as { payload: string; task_id: string; receipt: string } | undefined;
      if (known) {
        this.get(peer, known.task_id);
        if (known.payload !== payload) throw new Error("Message ID reuse with changed payload");
        return { task: this.get(peer, known.task_id), receipt: JSON.parse(known.receipt), duplicate: true };
      }
      if (this.db.prepare("SELECT message_id FROM messages WHERE origin=? AND sequence=?").get(event.origin_agent_id, event.origin_sequence)) throw new Error("Origin sequence reused");
      const context = this.context(peer, event.conversation_id);
      if (event.in_reply_to) {
        const reply = this.db.prepare("SELECT task_id FROM messages WHERE message_id=?").get(event.in_reply_to) as { task_id: string } | undefined;
        if (!reply) throw new Error("Reply not found");
        const replyTask = this.get(peer, reply.task_id);
        if (this.context(peer, replyTask.contextId).correlationId !== context.correlationId) throw new Error("Reply correlation mismatch");
      }
      let taskId = event.task_id;
      if (taskId) {
        const existing = this.get(peer, taskId);
        if (existing.contextId !== context.id) throw new Error("Task context mismatch");
        if (terminal.has(existing.state)) throw new Error("Cannot continue terminal task");
        if (!interrupted.has(existing.state) || existing.reconciliation !== "clear" || existing.cancelRequested) throw new Error("Task not awaiting input");
      }
      const budget = this.db.prepare("UPDATE correlations SET response_requests=response_requests+1 WHERE id=? AND response_requests<8").run(context.correlationId);
      if (budget.changes !== 1) throw new Error("Correlation response budget exhausted; requires owner escalation");
      if (taskId) this.db.prepare("UPDATE tasks SET state='TASK_STATE_SUBMITTED' WHERE id=?").run(taskId);
      else {
        taskId = `task-${randomUUID()}`;
        this.db.prepare("INSERT INTO tasks (id,context_id,owner,state) VALUES (?,?,?,'TASK_STATE_SUBMITTED')").run(taskId, context.id, peer);
      }
      const seq = this.db.prepare("INSERT INTO sequences VALUES (?,1) ON CONFLICT(origin) DO UPDATE SET value=value+1 RETURNING value").get(this.localAgentId) as { value: number };
      const receipt: ChannelEvent = {
        version: 1, channel_id: event.channel_id, message_id: `receipt-${randomUUID()}`, origin_agent_id: this.localAgentId,
        origin_sequence: seq.value, sender_agent_id: this.localAgentId, recipient_agent_id: peer,
        conversation_id: event.conversation_id, task_id: taskId, in_reply_to: event.message_id,
        kind: "receipt", response_required: false, text: `@${peer} Durably admitted.`, occurred_at: new Date().toISOString(),
      };
      this.db.prepare("INSERT INTO messages VALUES (?,?,?,?,?,?)").run(event.message_id, event.origin_agent_id, event.origin_sequence, payload, taskId, JSON.stringify(receipt));
      const insert = this.db.prepare("INSERT INTO outbox(message_id,event) VALUES (?,?)");
      insert.run(event.message_id, payload); insert.run(receipt.message_id, JSON.stringify(receipt));
      return { task: this.get(peer, taskId), receipt, duplicate: false };
    });
  }
  /** Local projection cursor, NOT peer-visible task/history listing. No deletion yet. */
  outbox(after = 0, limit = 100): { cursor: number; event: ChannelEvent }[] {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("Invalid outbox range");
    return (this.db.prepare("SELECT cursor,event FROM outbox WHERE cursor>? ORDER BY cursor LIMIT ?").all(after, limit) as { cursor: number; event: string }[]).map(r => ({ cursor: r.cursor, event: JSON.parse(r.event) }));
  }
  /** Local singleton worker claim; uncertain work blocks new actions until reconciled. */
  claimNext(): DurableTask | undefined {
    return this.transaction(() => {
      if (this.db.prepare("SELECT id FROM tasks WHERE state='TASK_STATE_WORKING' OR reconciliation='uncertain' LIMIT 1").get()) return undefined;
      const row = this.db.prepare("SELECT id FROM tasks WHERE state='TASK_STATE_SUBMITTED' AND cancel_requested=0 AND reconciliation='clear' ORDER BY rowid LIMIT 1").get() as { id: string } | undefined;
      if (!row) return undefined;
      this.db.prepare("UPDATE tasks SET state='TASK_STATE_WORKING' WHERE id=?").run(row.id); return taskView(this.task(row.id));
    });
  }
  transition(id: string, state: State): DurableTask {
    return this.transaction(() => {
      const task = this.task(id);
      if (task.reconciliation !== "clear") throw new Error("Task requires reconciliation");
      if (!transitions[task.state]?.includes(state)) throw new Error("Illegal task transition");
      if (state === "TASK_STATE_WORKING" && task.cancel_requested) throw new Error("Task cancellation requested");
      if (state === "TASK_STATE_WORKING" && this.db.prepare("SELECT id FROM tasks WHERE id<>? AND (state='TASK_STATE_WORKING' OR reconciliation='uncertain')").get(id)) throw new Error("Worker already active");
      this.db.prepare("UPDATE tasks SET state=? WHERE id=?").run(state, id); return taskView(this.task(id));
    });
  }
  requestCancel(peer: string, id: string): DurableTask {
    return this.transaction(() => {
      const task = this.get(peer, id);
      if (terminal.has(task.state)) throw new Error("Task not cancelable");
      this.db.prepare("UPDATE tasks SET cancel_requested=1 WHERE id=?").run(id); return this.get(peer, id);
    });
  }
  /** Only a worker that has established safe stopping may confirm this. */
  confirmCanceled(id: string): DurableTask {
    return this.transaction(() => {
      const task = this.task(id);
      if (!task.cancel_requested || terminal.has(task.state)) throw new Error("Task not cancelable");
      if (task.reconciliation !== "clear") throw new Error("Task requires reconciliation");
      this.db.prepare("UPDATE tasks SET state='TASK_STATE_CANCELED' WHERE id=?").run(id); return taskView(this.task(id));
    });
  }
  /** Call once under an exclusive service-start lock, NEVER on every connection/open. */
  recoverInFlight(): number {
    return this.transaction(() => Number(this.db.prepare("UPDATE tasks SET reconciliation='uncertain' WHERE state='TASK_STATE_WORKING' AND reconciliation='clear'").run().changes));
  }
  reconcile(id: string, state: State, evidence: string): DurableTask {
    if (typeof evidence !== "string" || !evidence.trim() || evidence.length > 4000) throw new Error("Reconciliation evidence required");
    if (!terminal.has(state)) throw new Error("Reconciliation cannot automatically replay work");
    return this.transaction(() => {
      const task = this.task(id); if (task.reconciliation !== "uncertain") throw new Error("Task is not uncertain");
      this.db.prepare("UPDATE tasks SET state=?,reconciliation='clear',evidence=? WHERE id=?").run(state, evidence, id);
      return taskView(this.task(id));
    });
  }
}
