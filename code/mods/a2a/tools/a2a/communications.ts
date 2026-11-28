import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
export type Communication={id:string;sender:string;recipient:string;kind:string;taskId:string|null;text:string;at:string|null;sequence:number};
/** Private records stay participant-only. Explicit channel records use the separately authenticated full-message projection. */
export function initializeCommunications(db:DatabaseSync,local:string):void{
 db.exec(`CREATE TABLE IF NOT EXISTS communications(sequence INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,sender TEXT NOT NULL,recipient TEXT NOT NULL,kind TEXT NOT NULL,task_id TEXT,text TEXT NOT NULL,at TEXT);`);
 if(!(db.prepare("PRAGMA table_info(communications)").all() as {name:string}[]).some(c=>c.name==="channel"))db.exec("ALTER TABLE communications ADD COLUMN channel TEXT;");
 const has=(table:string)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
 // Identifiers and local identity are validated by both callers; quote anyway.
 const who="'"+local.replaceAll("'","''")+"'";
 if(has('task_history')){
  // Bind every durable history entry to its input once, including retained history.
  // Later task continuations cannot reclassify a response/evidence into a new scope.
  db.exec(`CREATE TABLE IF NOT EXISTS communication_inputs(history_id TEXT PRIMARY KEY,input_id TEXT NOT NULL);
   INSERT OR IGNORE INTO communication_inputs SELECT h.id,(SELECT i.id FROM task_history i WHERE i.task_id=h.task_id AND i.kind='input' AND i.sequence<=h.sequence ORDER BY i.sequence DESC LIMIT 1) FROM task_history h WHERE EXISTS(SELECT 1 FROM task_history i WHERE i.task_id=h.task_id AND i.kind='input' AND i.sequence<=h.sequence);
   CREATE TRIGGER IF NOT EXISTS communication_input_binding AFTER INSERT ON task_history BEGIN
    INSERT OR IGNORE INTO communication_inputs SELECT NEW.id,id FROM task_history WHERE task_id=NEW.task_id AND kind='input' AND sequence<=NEW.sequence ORDER BY sequence DESC LIMIT 1;
   END;`);
  db.exec(`INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) SELECT 'in:'||h.id,CASE WHEN h.kind='input' THEN t.owner ELSE ${who} END,CASE WHEN h.kind='input' THEN ${who} ELSE t.owner END,h.kind,t.id,h.content,NULL FROM task_history h JOIN tasks t ON t.id=h.task_id WHERE h.kind IN ('input','response') ORDER BY h.sequence;
  CREATE TRIGGER IF NOT EXISTS communication_history AFTER INSERT ON task_history WHEN NEW.kind IN ('input','response') BEGIN
   INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) SELECT 'in:'||NEW.id,CASE WHEN NEW.kind='input' THEN owner ELSE ${who} END,CASE WHEN NEW.kind='input' THEN ${who} ELSE owner END,CASE WHEN NEW.kind='input' THEN 'request' ELSE 'reply' END,id,NEW.content,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM tasks WHERE id=NEW.task_id;
  END;
  CREATE TRIGGER IF NOT EXISTS communication_cancel AFTER UPDATE OF cancel_requested ON tasks WHEN NEW.cancel_requested=1 AND OLD.cancel_requested=0 BEGIN
   INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) VALUES ('cancel:'||NEW.id,NEW.owner,${who},'cancel',NEW.id,'CancelTask',strftime('%Y-%m-%dT%H:%M:%fZ','now'));END;
  CREATE TRIGGER IF NOT EXISTS communication_state AFTER UPDATE OF state ON tasks WHEN NEW.state<>OLD.state BEGIN
   INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) VALUES ('state:'||NEW.id||':'||NEW.state||':'||(SELECT COALESCE(MAX(sequence),0) FROM task_history WHERE task_id=NEW.id),${who},NEW.owner,'status',NEW.id,NEW.state,strftime('%Y-%m-%dT%H:%M:%fZ','now'));END;`);
 }
 if(has('outbound_messages')){
  db.exec(`INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) SELECT 'out:'||message_id,${who},peer,'request',json_extract(receipt,'$.taskId'),json_extract(payload,'$[0]'),NULL FROM outbound_messages ORDER BY rowid;
  CREATE TRIGGER IF NOT EXISTS communication_outbound AFTER INSERT ON outbound_messages BEGIN
   INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) VALUES ('out:'||NEW.message_id,${who},NEW.peer,'request',json_extract(NEW.receipt,'$.taskId'),json_extract(NEW.payload,'$[0]'),strftime('%Y-%m-%dT%H:%M:%fZ','now'));END;
  CREATE TRIGGER IF NOT EXISTS communication_receipt AFTER UPDATE OF receipt ON outbound_messages WHEN json_extract(NEW.receipt,'$.delivery')='received' BEGIN
   UPDATE communications SET task_id=json_extract(NEW.receipt,'$.taskId') WHERE id='out:'||NEW.message_id;
   INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) VALUES ('receipt:'||NEW.message_id,NEW.peer,${who},'receipt',json_extract(NEW.receipt,'$.taskId'),NEW.receipt,strftime('%Y-%m-%dT%H:%M:%fZ','now'));END;`);
 }
}
export function recordCommunication(db:DatabaseSync,record:Omit<Communication,'sequence'|'at'>):void{
 db.prepare('INSERT OR IGNORE INTO communications(id,sender,recipient,kind,task_id,text,at) VALUES (?,?,?,?,?,?,?)').run(record.id,record.sender,record.recipient,record.kind,record.taskId,record.text,new Date().toISOString());
}
export function communicationID(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
