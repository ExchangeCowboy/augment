import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,renameSync,existsSync,readFileSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
const product=resolve(process.env.AUGMENT_LEARNING_PRODUCT??join(import.meta.dirname,'../..'));
const {receipts,pendingReviews}=await import(pathToFileURL(join(product,'app/skill-learning.ts')).href);
function fixture(work:(root:string,old:string,current:string)=>void){const root=mkdtempSync(join(tmpdir(),'augment-skill-storage-')),old=join(root,'private/skill-learning/changes.db'),current=join(root,'memory/skill-learning.db');try{receipts(root,'origin');mkdirSync(join(root,'private/skill-learning'),{recursive:true});if(existsSync(current))renameSync(current,old);work(root,old,current);}finally{rmSync(root,{recursive:true,force:true});}}
test('first use migrates every learning/review table and pending work; repeat uses only memory',()=>fixture((root,old,current)=>{
 const db=new DatabaseSync(old);db.exec(`CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,session TEXT,at TEXT,usage TEXT);
 INSERT INTO changes VALUES ('receipt','origin','procedure','Created','rev','summary','date','background',0);
 INSERT INTO counters VALUES ('origin',7);
 INSERT INTO evidence(session,key,entry) VALUES ('origin','key','{"role":"user","content":"pending correction"}');
 INSERT INTO coverage VALUES ('origin',0,'{"watermark":1,"iterations":7,"changes":[]}');
 INSERT INTO reviews VALUES ('review','origin','date','[]');`);
 const before=Object.fromEntries(['changes','counters','evidence','coverage','reviews'].map(t=>[t,db.prepare('SELECT * FROM '+t).all()]));db.close();
 assert.equal(receipts(root,'origin')[0].id,'receipt');assert.ok(existsSync(current),'new memory store exists');assert.ok(!existsSync(old));assert.deepEqual(pendingReviews(root),['origin']);
 const after=new DatabaseSync(current);for(const [t,rows]of Object.entries(before))assert.deepEqual(after.prepare('SELECT * FROM '+t).all(),rows);after.close();receipts(root,'origin');assert.ok(!existsSync(old));
}));
test('dual locations refuse without overwriting either database',()=>fixture((root,old,current)=>{
 mkdirSync(join(root,'memory'),{recursive:true});writeFileSync(current,'destination sentinel');const a=readFileSync(old),b=readFileSync(current);
 assert.throws(()=>receipts(root,'origin'),/conflict|Both/i);assert.deepEqual(readFileSync(old),a);assert.deepEqual(readFileSync(current),b);
}));
test('legacy links refuse without touching outside bytes',()=>fixture((root,old,current)=>{
 const outside=join(root,'outside');renameSync(old,outside);symlinkSync(outside,old);const before=readFileSync(outside);assert.throws(()=>receipts(root,'origin'),/link|Unsafe/i);assert.deepEqual(readFileSync(outside),before);assert.ok(!existsSync(current));
}));
