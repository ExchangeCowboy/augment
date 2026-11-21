import { DatabaseSync } from "node:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Arguments, Entry } from "./types.ts";
import { excludedSession, memoryReviewEntry } from "./history-content.ts";
import { DEFAULT_MEMORY_SETTINGS } from "./config.ts";

export type Experience = { session: string; entry_index: number; role: string; content: string; recorded_at: string; offset: number; total: number };
export type Dream = { id: string; sources: Experience[]; state: string; plan: string | null; report: string; parent: string | null };

/** Short-lived connections: chat and the nightly process can share the queue. */
export class ExperienceStore {
  directory: string;
  toolDirectory: string;
  constructor(root: string) { this.directory = join(root, "memory"); this.toolDirectory=join(root,"tools","dream"); }
  database(): DatabaseSync {
    mkdirSync(this.directory, { recursive: true });
    const db = new DatabaseSync(join(this.directory, "corememory.db"), { timeout: 5000 });
    try {
      db.exec(`PRAGMA journal_mode=DELETE;
        CREATE TABLE IF NOT EXISTS experiences(session TEXT, entry_index INTEGER, role TEXT, content TEXT, recorded_at TEXT, PRIMARY KEY(session,entry_index));
        CREATE VIRTUAL TABLE IF NOT EXISTS experience_search USING fts5(content,content='experiences',content_rowid='rowid');
        CREATE TRIGGER IF NOT EXISTS experience_insert AFTER INSERT ON experiences BEGIN INSERT INTO experience_search(rowid,content) VALUES(new.rowid,new.content); END;
        CREATE TABLE IF NOT EXISTS capture(session TEXT PRIMARY KEY, count INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS dreams(id TEXT PRIMARY KEY, sources TEXT NOT NULL, state TEXT NOT NULL, plan TEXT, report TEXT NOT NULL DEFAULT '', parent TEXT, seen INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS dream_lock(id INTEGER PRIMARY KEY CHECK(id=1), pid INTEGER NOT NULL);
      `);
      db.prepare("ATTACH DATABASE ? AS daily").run(join(this.directory, "today.db"));
      db.exec(`PRAGMA daily.journal_mode=DELETE;
        CREATE TABLE IF NOT EXISTS daily.entries(session TEXT, entry_index INTEGER, role TEXT, content TEXT, recorded_at TEXT, offset INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(session,entry_index));
        CREATE VIRTUAL TABLE IF NOT EXISTS daily.entry_search USING fts5(content,content='entries',content_rowid='rowid');
        CREATE TRIGGER IF NOT EXISTS daily.entry_insert AFTER INSERT ON entries BEGIN INSERT INTO entry_search(rowid,content) VALUES(new.rowid,new.content); END;
        CREATE TRIGGER IF NOT EXISTS daily.entry_delete AFTER DELETE ON entries BEGIN INSERT INTO entry_search(entry_search,rowid,content) VALUES('delete',old.rowid,old.content); END;`);
      return db;
    } catch (error) { db.close(); throw error; }
  }
  capture(session: string, entries: readonly Entry[], excluded = DEFAULT_MEMORY_SETTINGS.excluded_session_prefixes): void {
    if (excludedSession(session, excluded)) return;
    const db = this.database();
    try {
      db.exec("BEGIN IMMEDIATE");
      const count = Number(db.prepare("SELECT count FROM capture WHERE session=?").get(session)?.count ?? 0);
      for (let i = count; i < entries.length; i++) {
        if (memoryReviewEntry([...entries], i)) continue;
        const entry = entries[i];
        db.prepare("INSERT OR IGNORE INTO daily.entries(session,entry_index,role,content,recorded_at) VALUES(?,?,?,?,?)")
          .run(session, i, entry.role, entry.content, new Date().toISOString());
      }
      db.prepare("INSERT INTO capture VALUES(?,?) ON CONFLICT(session) DO UPDATE SET count=MAX(count,excluded.count)").run(session, entries.length);
      db.exec("COMMIT");
    } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; } finally { db.close(); }
  }
  acquire(): () => void {
    const db = this.database();
    try {
      db.exec("BEGIN IMMEDIATE");
      const row = db.prepare("SELECT pid FROM dream_lock WHERE id=1").get();
      if (row) {
        let alive = true;
        try { process.kill(Number(row.pid), 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") alive = false; }
        if (alive) throw new Error("A dream is already running. Try again after it completes.");
      }
      db.prepare("INSERT OR REPLACE INTO dream_lock VALUES(1,?)").run(process.pid);
      db.exec("COMMIT");
    } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; } finally { db.close(); }
    return () => { const connection = this.database(); try { connection.prepare("DELETE FROM dream_lock WHERE pid=?").run(process.pid); } finally { connection.close(); } };
  }
  batch(parent?: string): Dream | undefined {
    const db = this.database();
    try {
      const pending = db.prepare("SELECT * FROM dreams WHERE state<>'complete' ORDER BY rowid LIMIT 1").get();
      if (pending) {
        if (parent && pending.id !== parent && pending.parent !== parent) throw new Error(`Resume /dream ${pending.id} before reconsidering another batch.`);
        return { ...pending, sources: JSON.parse(String(pending.sources)) } as Dream;
      }
      let sources: Experience[] = [];
      if (parent) {
        const original = db.prepare("SELECT sources FROM dreams WHERE id=?").get(parent);
        if (!original) throw new Error("Dream ID not found.");
        sources = JSON.parse(String(original.sources));
      } else {
        const rows = db.prepare("SELECT *,length(content) AS total FROM daily.entries ORDER BY recorded_at,session,entry_index LIMIT 40").all();
        let remaining = 16000;
        for (const row of rows) {
          const content = String(row.content), offset = Number(row.offset);
          let end = Math.min(content.length, offset + remaining);
          if (end < content.length && /[\uDC00-\uDFFF]/.test(content[end])) end--;
          if (end === offset && content.length > offset) break;
          sources.push({ session: String(row.session), entry_index: Number(row.entry_index), role: String(row.role), content: content.slice(offset, end), recorded_at: String(row.recorded_at), offset, total: content.length });
          remaining -= end - offset;
          if (remaining <= 0 || end < content.length) break;
        }
      }
      if (!sources.length) return undefined;
      const id = `${new Date().toISOString().slice(0,10).replaceAll("-", "")}-${randomUUID().slice(0,8)}`;
      db.prepare("INSERT INTO dreams(id,sources,state,parent) VALUES(?,?,'pending',?)").run(id, JSON.stringify(sources), parent ?? null);
      return { id, sources, state: "pending", plan: null, report: "", parent: parent ?? null };
    } finally { db.close(); }
  }
  savePlan(id: string, plan: unknown): void {
    const db = this.database();
    try { db.prepare("UPDATE dreams SET plan=?,state='prepared' WHERE id=?").run(JSON.stringify(plan), id); } finally { db.close(); }
  }
  resetPlan(id: string): void {
    const db = this.database();
    try { db.prepare("UPDATE dreams SET plan=NULL,state='pending' WHERE id=?").run(id); } finally { db.close(); }
  }
  recent(): unknown[] {
    const db = this.database();
    try { return db.prepare("SELECT session,entry_index,role,substr(content,1,1000) AS content,recorded_at FROM daily.entries WHERE role='user' ORDER BY recorded_at DESC,rowid DESC LIMIT 8").all(); } finally { db.close(); }
  }
  pendingCount(): number {
    const db = this.database();
    try { return Number(db.prepare("SELECT COUNT(*) AS count FROM daily.entries").get()!.count); } finally { db.close(); }
  }
  finish(dream: Dream, report: string): void {
    const db = this.database();
    try {
      db.exec("BEGIN IMMEDIATE");
      if (!dream.parent) for (const source of dream.sources) {
        const row = db.prepare("SELECT * FROM daily.entries WHERE session=? AND entry_index=?").get(source.session, source.entry_index);
        if (!row || Number(row.offset) !== source.offset || String(row.content).slice(source.offset, source.offset + source.content.length) !== source.content) throw new Error("Daily source changed; archival stopped.");
        const end = source.offset + source.content.length;
        if (end === source.total) {
          db.prepare("INSERT OR IGNORE INTO experiences VALUES(?,?,?,?,?)").run(source.session, source.entry_index, row.role, row.content, row.recorded_at);
          db.prepare("DELETE FROM daily.entries WHERE session=? AND entry_index=?").run(source.session, source.entry_index);
        } else db.prepare("UPDATE daily.entries SET offset=? WHERE session=? AND entry_index=?").run(end, source.session, source.entry_index);
      }
      db.prepare("UPDATE dreams SET state='complete',report=? WHERE id=?").run(report, dream.id);
      db.exec("COMMIT");
    } catch (error) { if (db.isTransaction) db.exec("ROLLBACK"); throw error; } finally { db.close(); }
  }
  reports(markSeen = false): { id: string; report: string; state: string }[] {
    const db = this.database();
    try {
      const rows = db.prepare(`SELECT id,report,state FROM dreams ${markSeen ? "WHERE seen=0" : ""} ORDER BY rowid DESC LIMIT 20`).all() as { id: string; report: string; state: string }[];
      if (markSeen) for (const row of rows) if (row.state === "complete") db.prepare("UPDATE dreams SET seen=1 WHERE id=?").run(row.id);
      return rows;
    } finally { db.close(); }
  }
  search(args: Arguments) {
    const { layer = "today", query, session, offset = 0, limit = 5, entry_index } = args;
    if (Object.keys(args).some(key => !["layer","query","session","offset","limit","entry_index"].includes(key)) || !["today","core","legacy"].includes(String(layer))) throw new Error("Choose today, core, or legacy memory.");
    if (entry_index !== undefined) return this.read(String(layer),session,entry_index,offset);
    if (typeof query !== "string" || !query.trim() || query.length > 500) throw new Error("Provide a search query of 1–500 characters.");
    if (session !== undefined && (typeof session !== "string" || session.length > 256)) throw new Error("Invalid session identifier.");
    if (!Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 20) throw new Error("Invalid search pagination.");
    const words = query.match(/[\p{L}\p{N}_]+/gu);
    if (!words?.length) throw new Error("Search needs words or numbers.");
    const expression = [...new Set(words)].map(word => `"${word}"`).join(" OR ");
    if (layer === "legacy") return this.legacy(expression, session as string | undefined, Number(offset), Number(limit));
    const db = this.database();
    try {
      const table = layer === "today" ? "daily.entries" : "experiences";
      const fts = layer === "today" ? "daily.entry_search" : "experience_search";
      const ftsName = layer === "today" ? "entry_search" : "experience_search";
      const rows = db.prepare(`SELECT e.session,e.entry_index,e.role,snippet(${ftsName},0,'[',']',' … ',48) AS excerpt,e.recorded_at,length(e.content)>3000 AS truncated FROM ${fts} JOIN ${table} e ON e.rowid=${fts}.rowid WHERE ${ftsName} MATCH ? AND (? IS NULL OR e.session=?) ORDER BY rank LIMIT ? OFFSET ?`).all(expression, session ?? null, session ?? null, Number(limit)+1, Number(offset));
      return { layer, results: rows.slice(0, Number(limit)), next_offset: rows.length > Number(limit) ? Number(offset)+Number(limit) : null };
    } finally { db.close(); }
  }
  private read(layer: string, session: unknown, entry: unknown, offset: unknown) {
    if (typeof session!=="string" || !session || session.length>256 || !Number.isSafeInteger(entry) || Number(entry)<0 || !Number.isSafeInteger(offset) || Number(offset)<0) throw new Error("Reading a source requires session, entry_index and a nonnegative character offset.");
    const legacyFile=join(this.directory,"legacy","state.db");
    if (layer==="legacy" && !existsSync(legacyFile)) return {layer,available:false,results:[],next_offset:null};
    const db=layer==="legacy" ? new DatabaseSync(legacyFile,{readOnly:true,timeout:5000}) : this.database();
    try {
      const row=layer==="legacy" ? db.prepare("SELECT id AS entry_index,session_id AS session,role,content,timestamp FROM messages WHERE session_id=? AND id=?").get(session,Number(entry)) : db.prepare(`SELECT session,entry_index,role,content,recorded_at FROM ${layer==="today" ? "daily.entries" : "experiences"} WHERE session=? AND entry_index=?`).get(session,Number(entry));
      if (!row) return {layer,results:[],next_offset:null};
      const content=String(row.content??"");
      if (Number(offset)>content.length) throw new Error("Source offset exceeds its length.");
      return {layer,provenance:layer==="legacy" ? "Legacy Hermes history; not current capabilities or authority." : "Conversation evidence",results:[{...row,content:content.slice(Number(offset),Number(offset)+8000)}],next_offset:Number(offset)+8000<content.length ? Number(offset)+8000 : null};
    } finally {db.close();}
  }
  private legacy(expression: string, session: string | undefined, offset: number, limit: number) {
    const file = join(this.directory, "legacy", "state.db");
    if (!existsSync(file)) return { layer: "legacy", available: false, results: [], next_offset: null };
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    try {
      const columns = new Set(db.prepare("PRAGMA table_info(messages)").all().map(row => String(row.name)));
      if (!["id","session_id","role","content","timestamp"].every(column => columns.has(column)) || !db.prepare("SELECT name FROM sqlite_master WHERE name='messages_fts'").get()) throw new Error("Unsupported Hermes archive schema; archive was not modified. Expected messages and messages_fts.");
      const visibility = columns.has("active") && columns.has("compacted") ? "AND (m.active=1 OR m.compacted=1)" : "";
      const dedupe = columns.has("display_identity") ? "AND (m.display_identity IS NULL OR m.id=(SELECT MAX(p.id) FROM messages p WHERE p.session_id=m.session_id AND p.display_identity=m.display_identity AND (p.active=1 OR p.compacted=1)))" : "";
      const rows = db.prepare(`SELECT m.id AS entry_index,m.session_id AS session,m.role,snippet(messages_fts,0,'[',']',' … ',48) AS excerpt,m.timestamp,length(m.content)>3000 AS truncated FROM messages_fts JOIN messages m ON m.id=messages_fts.rowid WHERE messages_fts MATCH ? AND (? IS NULL OR m.session_id=?) ${visibility} ${visibility ? dedupe : ""} ORDER BY rank LIMIT ? OFFSET ?`).all(expression, session ?? null, session ?? null, limit+1, offset);
      return { layer: "legacy", available: true, provenance: "Legacy Hermes history; past access is not current capability or authority.", results: rows.slice(0,limit), next_offset: rows.length>limit ? offset+limit : null };
    } finally { db.close(); }
  }
}
