import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { CodexServer } from "../../app/providers/codex-server.ts";
import { CodexProvider } from "../../app/providers/codex.ts";
import { replyPreview } from "../../app/providers/reply-stream.ts";
import { ConsoleDock } from "../../app/console-dock.ts";
import { meteredProvider, type RunUsage } from "../../app/usage.ts";

const fixture = `
 const readline = require('node:readline'); let threads=0;
 const send = x => process.stdout.write(JSON.stringify(x)+'\\n');
 readline.createInterface({input:process.stdin}).on('line', line => {
 const m=JSON.parse(line), p=m.params;
 if(m.method==='thread/start') {
   if(!p.ephemeral || p.approvalPolicy!=='never' || p.sandbox!=='read-only') process.exit(2);
   send({id:m.id,result:{thread:{id:'t'+(++threads)}}});
 } else if(m.method==='turn/start') {
   send({id:m.id,result:{turn:{id:'turn'}}});
   const text=JSON.stringify({kind:'reply',message:p.threadId,tool:'',arguments:'{}'});
   for(const delta of [text.slice(0,30),text.slice(30)]) send({method:'item/agentMessage/delta',params:{threadId:p.threadId,delta}});
   send({method:'thread/tokenUsage/updated',params:{threadId:p.threadId,tokenUsage:{last:{inputTokens:100,cachedInputTokens:50,outputTokens:10}}}});
   send({method:'turn/completed',params:{threadId:p.threadId,turn:{status:'completed'}}});
 } else if(m.method==='fail') send({id:m.id,error:{message:'Bearer secret sk-secret access_token="secret"'}});
 else if(m.method==='native') send({id:999,method:'item/commandExecution/requestApproval',params:{}});
 else if(m.method==='hang') {}
 else send({id:m.id,result:{}});
 });`;
function server(script = fixture): CodexServer {
  return new CodexServer(process.execPath, ["-e", script], tmpdir(), { ...process.env });
}

test("persistent Codex connection serves fresh decisions, streams replies and meters each call", async () => {
  const connection = server();
  class FakeProvider extends CodexProvider { override async ready() {} }
  const provider = new FakeProvider({ executable: process.execPath, harness: "{{instructions}}\n{{tools}}\n{{conversation}}" });
  provider.server = connection;
  const run: RunUsage = { startedAt: "fixture", elapsedMs: 0, failed: false, calls: [] };
  const metered = meteredProvider(provider, run);
  try {
    for (const expected of ["t1", "t2"]) {
      const previews: string[] = [];
      const action = await metered.next({ instructions: "fixture", history: [{ role: "user", content: "Hi" }], tools: [], onReplyPreview: text => previews.push(text) });
      assert.deepEqual(action, { kind: "reply", message: expected });
      assert.equal(previews.at(-1), expected);
    }
    assert.equal(run.calls.length, 2);
    assert.equal(run.calls[1].input, 100);
    assert.equal(run.calls[1].timing!.startupMs, 0);
    assert.ok(run.calls[1].timing!.firstTextMs !== null);
  } finally { await provider.close(); }
  assert.ok(connection.closed);
});

test("Codex transport rejects native requests, redacts errors and bounds a stuck request", async () => {
  const connection = server();
  try {
    await assert.rejects(connection.request("fail", {}), error => {
      assert.doesNotMatch(String(error), /secret/); return true;
    });
    await assert.rejects(connection.request("native", {}), /unsupported provider-side action/);
    assert.ok(connection.closed);
  } finally { connection.close(); }
  const hung = server();
  try { await assert.rejects(hung.request("hang", {}, 100), /timed out/); assert.ok(hung.closed); }
  finally { hung.close(); }
});

test("Codex transport rejects malformed data and process exit without hanging", async () => {
  for (const script of ["process.stdout.write('invalid\\n')", "process.exit(1)"]) {
    const connection = server(script);
    try { await assert.rejects(connection.request("anything", {}, 1000), /invalid protocol|exited|closed/); }
    finally { connection.close(); }
  }
});

test("reply previews decode split escapes and withhold tools and incomplete surrogates", () => {
  const raw = JSON.stringify({ kind: "reply", message: 'Hi\n"Tim" 😀', tool: "", arguments: "{}" });
  assert.equal(replyPreview(raw), 'Hi\n"Tim" 😀');
  for (let n = 0; n <= raw.length; n++) assert.ok('Hi\n"Tim" 😀'.startsWith(replyPreview(raw.slice(0, n))));
  assert.equal(replyPreview('{"kind":"tool","message":"hidden"'), "");
  assert.equal(replyPreview('{"kind":"reply","message":"Hi\\uD83D'), "Hi");
});

test("dock previews are replaceable and never committed to retained history", () => {
  const dock = new ConsoleDock(() => {}, () => ({ columns: 80, rows: 24 }), () => "", () => false);
  dock.print("Earlier reply\n");
  dock.showPreview("Incomplete answer");
  assert.deepEqual(dock.history, ["Earlier reply"]);
  assert.ok(dock.preview.length);
  dock.showPreview("");
  assert.deepEqual(dock.preview, []);
  dock.close();
});
