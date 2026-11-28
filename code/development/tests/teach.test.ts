import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TeachStore, exportTopic } from "../../mods/teach-agent/tools/teach-agent/store.ts";
import { createDocument, readDocument, updateDocument } from "../../mods/cortex/tools/cortex/store.ts";

const fixture=()=>{const root=mkdtempSync(join(tmpdir(),"augment-teach-"));mkdirSync(join(root,"memory"));return root;};
const doc="# Lantern\nPrerequisites: task_write.\nWrite Amber Finch to result.txt.\nVerify with task_read.\nTroubleshooting: do not overwrite existing files.\n";
const bundle=(root:string)=>{createDocument(root,"Lessons/Lantern.md",doc);return exportTopic(root,["Lessons/Lantern.md"],{platforms:[process.platform],tools:["task_write","task_read"]});};
test("teaching requires exact local permission, retains provenance and readback, never repeats task admission",()=>{
 const teacher=fixture(),recipient=fixture(),b=bundle(teacher),s=new TeachStore(recipient);let admitted=0;
 try {
  assert.throws(()=>s.receive("teacher",{action:"inspect",id:"lesson1"},()=>"task"));
  s.permit("teacher","lesson1",["Lessons/Lantern.md"],"Follow the lesson and write result.txt.");
  const cap=s.receive("teacher",{action:"inspect",id:"lesson1"},()=>"task");assert.equal(cap.platform,process.platform);
  const input={action:"import",id:"lesson1",bundle:b};
  const result=s.receive("teacher",input,()=>{admitted++;return "task";});assert.equal(result.phase,"copied");assert.equal(admitted,1);
  s.receive("teacher",input,()=>{admitted++;return "task2";});assert.equal(admitted,1);
  const status=s.receive("teacher",{action:"status",id:"lesson1"},()=>"task");assert.equal(status.documents?.[0].content,doc);assert.equal(status.source,"teacher");
  assert.throws(()=>s.receive("intruder",{action:"status",id:"lesson1"},()=>"task"));
  assert.equal(readDocument(recipient,"Lessons/Lantern.md").content,doc);
 }finally{s.close();}
});
test("incompatible destinations return concrete missing tools/platform and do not import",()=>{
 const t=fixture(),r=fixture(),b=bundle(t),s=new TeachStore(r);
 try{s.permit("teacher","lesson2",["Lessons/Lantern.md"],"Demonstrate.");b.requirements.tools.push("run-command");b.requirements.platforms=["nonexistent-os"];
 const out=s.receive("teacher",{action:"import",id:"lesson2",bundle:b},()=>{throw Error("must not run");});
 assert.equal(out.phase,"incompatible");assert.deepEqual(out.missing_tools,["run-command"]);assert.throws(()=>readDocument(r,"Lessons/Lantern.md"));}finally{s.close();}
});
test("destination edits after permission conflict and are preserved; changed-payload retry rejected",()=>{
 const t=fixture(),r=fixture(),b=bundle(t),s=new TeachStore(r);createDocument(r,"Lessons/Lantern.md","Original");
 try{s.permit("teacher","lesson3",["Lessons/Lantern.md"],"Demonstrate.");const d=readDocument(r,"Lessons/Lantern.md");updateDocument(r,d.path,d.revision,"Original","Newer owner edit");
 assert.throws(()=>s.receive("teacher",{action:"import",id:"lesson3",bundle:b},()=>"task"),/conflict/i);assert.equal(readDocument(r,d.path).content,"Newer owner edit");
 assert.throws(()=>s.receive("teacher",{action:"import",id:"lesson3",bundle:{...b,documents:[]}},()=>"task"));}finally{s.close();}
});
test("uncertain task admission is durable and never automatically retried",()=>{
 const t=fixture(),r=fixture(),b=bundle(t),s=new TeachStore(r);let calls=0;
 try{s.permit("teacher","lesson4",["Lessons/Lantern.md"],"Demonstrate.");const input={action:"import",id:"lesson4",bundle:b};
 assert.throws(()=>s.receive("teacher",input,()=>{calls++;throw Error("lost admission reply");}));
 const out=s.receive("teacher",input,()=>{calls++;return "task";});assert.equal(out.phase,"outcome_unknown");assert.equal(calls,1);}finally{s.close();}
});
test("ordinary teaching skill is discoverable and describes real runtime actions",()=>{
 const text=readFileSync(new URL("../../mods/teach-agent/skills/augment-teach/SKILL.md",import.meta.url),"utf8");assert.match(text,/name: augment-teach/);assert.match(text,/teach another agent/i);assert.match(text,/permit/);assert.match(text,/demonstrat/i);assert.match(text,/newer edits/i);
});
