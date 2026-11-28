import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {a2aFixture} from "./a2a-fixture.ts";
import {ToolRegistry} from "../../app/tool-registry.ts";
const tools=[fileURLToPath(new URL("../../tools",import.meta.url)),fileURLToPath(new URL("../../mods/a2a/tools",import.meta.url))];
test("A2A schema-aware discovery seeds once without databases/listeners, preserves nested settings and disables dispatch",async()=>{
 const f=a2aFixture();try {let r=new ToolRegistry(tools,join(f.roots[0],"config"));assert.equal(r.has("a2a"),true);
 const file=join(f.roots[0],"config","a2a.toml");const before=readFileSync(file,"utf8");assert.match(before,/inbound_enabled = false/);assert.equal(existsSync(join(f.roots[0],"data/a2a","a2a.db")),false);
 const changed=before.replace("enabled = true","enabled = false")+'\n[peers.Trip]\nagent_id="Trip"\nurl="http://127.0.0.1:9934/"\nprotocol_version="1.0"\ncredential_env="AUGMENT_A2A_TRIP_TOKEN"\nchannels=[]\n';writeFileSync(file,changed);
 r=new ToolRegistry(tools,join(f.roots[0],"config"));assert.equal(readFileSync(file,"utf8"),changed);assert.equal(r.enabled("a2a"),false);assert.ok(!r.specs().some(t=>t.name==="a2a"));await assert.rejects(r.execute("a2a",{action:"peers"},{} as never),/disabled/i);
 }finally{f.cleanup();}
});
