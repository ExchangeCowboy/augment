import { DatabaseSync } from "node:sqlite";
import { mkdirSync, lstatSync, openSync, closeSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { A2AConfig } from "../tools/a2a/config.ts";

function database(root:string,name:string):DatabaseSync {
 const directory=join(root,"app","temp");mkdirSync(directory,{recursive:true,mode:0o700});
 for(const p of [root,join(root,"app"),directory])if(lstatSync(p).isSymbolicLink())throw new Error("Invalid coordination path");
 const file=join(directory,name);
 try { closeSync(openSync(file,"wx",0o600)); } catch(e) { if((e as NodeJS.ErrnoException).code!=="EEXIST")throw e; }
 if(!lstatSync(file).isFile()||lstatSync(file).isSymbolicLink())throw new Error("Invalid coordination database");
 const db=new DatabaseSync(file);db.exec("PRAGMA busy_timeout=100; PRAGMA synchronous=FULL;");return db;
}
/** OS-released SQLite writer lock: never unlink a stale-looking lock file. */
export class ServiceLock {
 private db?:DatabaseSync;
 constructor(root:string) {
  const db=database(root,"a2a-service-lock.db");
  try { db.exec("BEGIN IMMEDIATE");this.db=db; }
  catch { db.close();throw new Error("A2A service already running or locked"); }
 }
 close():void { if(this.db){this.db.exec("ROLLBACK");this.db.close();this.db=undefined;} }
}
/** Cooperative coordination, not an OS sandbox. Abandoned owners never expire on a clock. */
export class SessionGate {
 private db:DatabaseSync;
 constructor(root:string) {
  this.db=database(root,"a2a-sessions.db");this.db.exec("CREATE TABLE IF NOT EXISTS owners(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS worker(id INTEGER PRIMARY KEY CHECK(id=1));");
  this.transaction(()=>{if(!(this.db.prepare("PRAGMA table_info(worker)").all() as {name:string}[]).some(c=>c.name==="policy"))this.db.exec("ALTER TABLE worker ADD COLUMN policy TEXT NOT NULL DEFAULT 'queue_while_interactive'");});
 }
 private transaction<T>(body:()=>T):T { this.db.exec("BEGIN IMMEDIATE");try {const v=body();this.db.exec("COMMIT");return v;}catch(e){this.db.exec("ROLLBACK");throw e;} }
 enterOwner():string { return this.transaction(()=>{if(this.db.prepare("SELECT 1 FROM worker WHERE policy != 'isolated_while_interactive'").get())throw new Error("Inbound work active or uncertain; reconcile before starting owner session");const id=randomUUID();this.db.prepare("INSERT INTO owners VALUES (?)").run(id);return id;}); }
 leaveOwner(id:string):void { this.db.prepare("DELETE FROM owners WHERE id=?").run(id); }
 claimWorker(policy:A2AConfig["incoming_policy"]="queue_while_interactive"):boolean { return this.transaction(()=>{if(!["queue_while_interactive","isolated_while_interactive"].includes(policy))throw new Error("Invalid worker policy");if((policy==="queue_while_interactive"&&this.db.prepare("SELECT 1 FROM owners").get())||this.db.prepare("SELECT 1 FROM worker").get())return false;this.db.prepare("INSERT INTO worker(id,policy) VALUES (1,?)").run(policy);return true;}); }
 releaseWorker():void { this.db.prepare("DELETE FROM worker WHERE id=1").run(); }
 /** Service startup only, AFTER exclusive lock and durable in-flight recovery. */
 recoverWorker():void { this.releaseWorker(); }
 close():void {this.db.close();}
}
