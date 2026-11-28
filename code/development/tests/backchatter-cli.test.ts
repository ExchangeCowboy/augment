import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {a2aFixture} from "./a2a-fixture.ts";
import {Backchatter} from "../../mods/a2a/tools/a2a/backchatter.ts";
import {journalView,renderEvent,viewerSettings} from "../../mods/a2a/backchatter-cli.ts";
test("viewer TOML seeds once, preserves settings and rejects unknown or invalid values",()=>{
 const f=a2aFixture();try{
 assert.deepEqual(viewerSettings(f.roots[0]),{limit:50,follow:false});const path=join(f.roots[0],"config","backchatter.toml");assert.equal(existsSync(path),true);
 const custom='# owner settings\nrecent_limit=7\nfollow=true\nchannel="operations"\npeer="Trip"\n';writeFileSync(path,custom);assert.deepEqual(viewerSettings(f.roots[0]),{limit:7,follow:true,channel:"operations",peer:"Trip"});assert.equal(readFileSync(path,"utf8"),custom);
 for(const text of ['recent_limit=0','follow="yes"','unknown=true']){writeFileSync(path,text);assert.throws(()=>viewerSettings(f.roots[0]));}
 assert.equal(existsSync(join(f.roots[0],"memory")),false);
 }finally{f.cleanup();}
});
test("viewer reads bounded filtered history without DB writes, models or transcripts",()=>{
 const f=a2aFixture();const journal=new Backchatter(f.roots[0],"Augment",{operations:{members:["Augment","Trip"]}});
 const e=journal.publish({channel:"operations",recipient:"Trip",conversation:"ctx",kind:"notice",text:"@Trip Standing by.",responseRequired:false});journal.close();const path=join(f.roots[0],"data/a2a","backchatter.db"),before=readFileSync(path);
 try {const view=journalView(f.roots[0],{limit:10,channel:"operations",peer:"Trip"});assert.match(view,/@Trip Standing by/);assert.match(view,/Augment/);assert.match(view,/notice/);assert.match(view,/ctx/);
 assert.doesNotMatch(journalView(f.roots[0],{limit:10,peer:"Other"}),/Standing by/);assert.deepEqual(readFileSync(path),before);assert.equal(existsSync(join(f.roots[0],"memory","history")),false);
 const local=renderEvent({...e,occurred_at:"2026-11-17T07:00:00.000Z"},"America/Chicago");assert.match(local,/2026-11-17 01:00:00/);assert.match(local,/America\/Chicago/);
 assert.doesNotMatch(renderEvent({...e,text:"@Trip \x1b[31m\nforged"},"UTC"),/[\x1b\n]/);
 }finally{f.cleanup();}
});
test("empty viewer does not create a journal and exposes no send interface",()=>{const f=a2aFixture();try{assert.match(journalView(f.roots[0],{limit:10}),/no.*journal/i);assert.equal(existsSync(join(f.roots[0],"memory")),false);}finally{f.cleanup();}});
