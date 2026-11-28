import { test } from "node:test";
import assert from "node:assert/strict";
import {mkdirSync,writeFileSync,readFileSync,readdirSync,lstatSync,existsSync,chmodSync} from "node:fs";
import {join} from "node:path";
import {a2aFixture} from "./a2a-fixture.ts";
import {isolatedCodexEnvironment,peerProvider} from "../../mods/a2a/tools/a2a/provider.ts";
import {runPeerTask} from "../../mods/a2a/tools/a2a/runner.ts";
test("actual peer provider subprocess receives only task context, disables native capabilities and fails native requests",{skip:process.platform==="win32"},async()=>{
 const f=a2aFixture(),owner=join(f.roots[0],"codex"),capture=join(f.roots[0],"wire.jsonl"),executable=join(f.roots[0],"codex-fixture");mkdirSync(owner);
 writeFileSync(join(owner,"AGENTS.md"),"PRIVATE_OWNER_SENTINEL");writeFileSync(join(owner,"config.toml"),'developer_instructions="PRIVATE_OWNER_SENTINEL"');
 const previous={AUGMENT_CODEX_BIN:process.env.AUGMENT_CODEX_BIN,CODEX_HOME:process.env.CODEX_HOME,OWNER_SECRET:process.env.OWNER_SECRET};
 const script=`#!${process.execPath}
const fs=require('node:fs'),readline=require('node:readline');
const record=x=>fs.appendFileSync(${JSON.stringify(capture)},JSON.stringify(x)+'\\n');
record({argv:process.argv.slice(2),homeEntries:fs.readdirSync(process.env.CODEX_HOME),secretPresent:!!process.env.OWNER_SECRET});
if(process.argv[2]==='login'){process.stderr.write('Logged in using ChatGPT');process.exit(0);}
const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);record(m);if(!m.id)return;
if(m.method==='thread/start')send({id:m.id,result:{thread:{id:'fixture-thread'}}});
else if(m.method==='turn/start'){send({id:m.id,result:{turn:{id:'fixture-turn'}}});send({id:998,method:'item/commandExecution/requestApproval',params:{command:'never-run'}});}
else if(m.method==='config/read')send({id:m.id,result:{config:{}}});
else send({id:m.id,result:{}});});
`;
 writeFileSync(executable,script);chmodSync(executable,0o700);process.env.AUGMENT_CODEX_BIN=executable;process.env.CODEX_HOME=owner;process.env.OWNER_SECRET="PRIVATE_SECRET_SENTINEL";
 try{
 await assert.rejects(runPeerTask(f.roots[1],"wire-task","TASK_ONLY_SENTINEL",()=>peerProvider(f.roots[1],{type:"codex"}),()=>false),/unsupported provider-side action/);
 const wire=readFileSync(capture,"utf8");assert.doesNotMatch(wire,/PRIVATE_OWNER_SENTINEL|PRIVATE_SECRET_SENTINEL/);
 const messages=wire.trim().split("\n").map(line=>JSON.parse(line));const launch=messages.find(m=>m.argv?.[0]==="app-server");assert.equal(launch.secretPresent,false);assert.deepEqual(launch.homeEntries,[]);
 for(const name of ["shell_tool","hooks","plugins","apps","browser_use","computer_use","multi_agent","skill_search"])assert.ok(launch.argv.some((v:string,i:number)=>v==="--disable"&&launch.argv[i+1]===name));
 assert.ok(launch.argv.includes("project_doc_max_bytes=0"));const thread=messages.find(m=>m.method==="thread/start").params;
 assert.equal(thread.ephemeral,true);assert.equal(thread.sandbox,"read-only");assert.equal(thread.developerInstructions,"");assert.match(thread.baseInstructions,/task_read/);assert.doesNotMatch(thread.baseInstructions,/run_command|update_memory|save_skill/);
 assert.match(JSON.stringify(messages.find(m=>m.method==="turn/start").params),/TASK_ONLY_SENTINEL/);
 assert.ok(!readdirSync(join(f.roots[1],"app","temp")).some(n=>n.startsWith("a2a-codex-")));assert.equal(readFileSync(join(owner,"AGENTS.md"),"utf8"),"PRIVATE_OWNER_SENTINEL");
 }finally{for(const [k,v]of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}f.cleanup();}
});
test("peer Codex home excludes owner instructions/config/environment without copying authentication",async()=>{
 const f=a2aFixture();const owner=join(f.roots[0],"codex");mkdirSync(owner);writeFileSync(join(owner,"auth.json"),'SYNTHETIC_AUTH_FIXTURE');writeFileSync(join(owner,"AGENTS.md"),'PRIVATE_OWNER_SENTINEL');writeFileSync(join(owner,"config.toml"),'developer_instructions="PRIVATE_OWNER_SENTINEL"');
 try {const isolated=await isolatedCodexEnvironment(f.roots[1],{HOME:f.roots[0],CODEX_HOME:owner,PATH:process.env.PATH,AUGMENT_A2A_TOKEN:"SECRET_FIXTURE",OPENAI_API_KEY:"SECRET_FIXTURE",CODEX_API_KEY:"SECRET_FIXTURE",OTHER_SECRET:"SECRET_FIXTURE"});
 try{assert.notEqual(isolated.env.CODEX_HOME,owner);assert.deepEqual(readdirSync(isolated.env.CODEX_HOME!),["auth.json"]);assert.equal(lstatSync(join(isolated.env.CODEX_HOME!,"auth.json")).isSymbolicLink(),true);assert.equal(readFileSync(join(owner,"auth.json"),"utf8"),'SYNTHETIC_AUTH_FIXTURE');assert.doesNotMatch(JSON.stringify(isolated.env),/PRIVATE_OWNER_SENTINEL|SECRET_FIXTURE/);assert.ok(isolated.env.PATH);}
 finally{await isolated.close();assert.equal(existsSync(isolated.env.CODEX_HOME!),false);}
 assert.equal(readFileSync(join(owner,"AGENTS.md"),"utf8"),'PRIVATE_OWNER_SENTINEL');
 }finally{f.cleanup();}
});
