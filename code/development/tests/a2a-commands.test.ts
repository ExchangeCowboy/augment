import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {writeFileSync,readFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {ToolRegistry} from "../../app/tool-registry.ts";
import {a2aFixture} from "./a2a-fixture.ts";
const cli=fileURLToPath(new URL("../../app/cli.ts",import.meta.url));
test("exact serve and backchatter commands are explicit; viewer requires no provider and cannot send",()=>{
 const help=spawnSync(process.execPath,[cli,"--help"],{encoding:"utf8"});assert.match(help.stdout,/augment serve/);assert.match(help.stdout,/augment backchatter/);
 const f=a2aFixture();try{new ToolRegistry([fileURLToPath(new URL("../../tools",import.meta.url)),fileURLToPath(new URL("../../mods/a2a/tools",import.meta.url))],join(f.roots[0],"config"));writeFileSync(join(f.roots[0],"config/mods.toml"),'[mods]\na2a = true\n');const env={...process.env,AUGMENT_DATA_DIR:f.roots[0],AUGMENT_CODEX_BIN:"/nonexistent-model-provider"};
 const viewer=spawnSync(process.execPath,[cli,"backchatter","--recent","10"],{env,encoding:"utf8",input:"Send a task\n",timeout:10000});assert.equal(viewer.status,0,viewer.stderr);assert.match(viewer.stdout,/No local Backchatter journal/);assert.equal(existsSync(join(f.roots[0],"memory")),false);
 const file=join(f.roots[0],"config","a2a.toml");writeFileSync(file,readFileSync(file,"utf8").replace("enabled = true","enabled = false"));
 const disabled=spawnSync(process.execPath,[cli,"backchatter"],{env,encoding:"utf8",timeout:10000});assert.equal(disabled.status,1);assert.match(disabled.stderr,/disabled/i);
 const inbound=spawnSync(process.execPath,[cli,"serve","--demo"],{env,encoding:"utf8",timeout:10000});assert.equal(inbound.status,1);assert.match(inbound.stderr,/disabled/i);
 }finally{f.cleanup();}
});
