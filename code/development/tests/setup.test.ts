import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, readFile, readdir, rm, cp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runProcess } from "../../app/process.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import { parseConfig, loadConfig, TOOL_NAMES } from "../../app/config.ts";
import { setupText, runSetup } from "../../app/setup.ts";
import { createProvider } from "../../app/providers/index.ts";
import { HttpProvider } from "../../app/providers/http.ts";

const harnesses = { harness: "{{instructions}}\n{{tools}}\n{{conversation}}", compactionHarness: "compact {{instructions}}\n{{tools}}\n{{conversation}}", dreamHarness: "memory {{instructions}}\n{{tools}}\n{{conversation}}" };

test("fresh HTTP chat reaches its prompt and exits with Codex unavailable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "augment-startup-"));
  try {
    for (const folder of ["app", "tools", "mods", "config", "skills", "identity"]) await cp(folder, join(directory, folder), { recursive: true });
    await cp("package.json", join(directory, "package.json"));
    await symlink(resolve("node_modules"), join(directory, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    await writeFile(join(directory, "config", "augment.toml"), '[provider]\ntype = "openai-compatible"\nmodel = "fixture"\nbase_url = "http://127.0.0.1:1/v1"\n[onboarding]\nfirst_run = false\n');
    const result = await runProcess(process.execPath, [join(directory, "app", "cli.ts"), "chat"], {
      cwd: directory, input: "/exit\n", env: { ...process.env, AUGMENT_DATA_DIR: directory, AUGMENT_CODEX_BIN: join(directory, "missing-codex.exe") },
    });
    assert.equal(result.exitCode, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /fixture/);
    assert.match(result.stdout, /YOU/);
    assert.match(result.stdout, /Session closed/);
    assert.doesNotMatch(result.stdout + result.stderr, /requires Codex|connection failed/);
    await writeFile(join(directory,"config/mods.toml"),"[mods]\nload-skill=true\nrun-command=true\n");
    const demo = await runProcess(process.execPath, [join(directory, "app", "cli.ts"), "--demo"], { cwd: directory,env:{...process.env,AUGMENT_DATA_DIR:directory} });
    assert.equal(demo.exitCode, 0, demo.stderr + demo.stdout);
    assert.match(demo.stdout, /Augment command runner works/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("provider configuration validates explicit connections and retains legacy defaults", () => {
  assert.deepEqual(parseConfig({ provider: { model: "old" } }).provider, { model: "old" });
  for (const provider of [ { type: "other" }, { type: "openai-compatible" }, { base_url: "https://example.com/v1" },
    { type: "openai-compatible", model: "test", base_url: "http://remote.example/v1" },
    { type: "openai-compatible", model: "test", base_url: "https://user:secret@example.com/v1" },
    { type: "openai-compatible", model: "test", base_url: "https://example.com/v1?key=secret" },
    { type: "openai-compatible", model: "test", base_url: "https://example.com/v1", api_key_env: "sk-secret" },
  ]) assert.throws(() => parseConfig({ provider }));
});

test("setup preserves other settings/comments, saves a recovery copy, and cancellation is inert", async () => {
  const directory = await mkdtemp(join(tmpdir(), "augment-setup-"));
  const file = join(directory, "augment.toml");
  const source = '# retained\n[tools]\nrun_command = false\n[provider]\nmodel = "old"\n[agent]\n# budget\nmax_decisions = 7\n';
  try {
    await writeFile(file, source);
    await writeFile(join(directory,"mods.toml"),"[mods]\nrun-command=true\n");
    const answers = ["openai-compatible", "http://localhost:11434/v1", "-", "local-model", ...[...TOOL_NAMES].sort().map(n => n === "run-command" ? "no" : "yes"), "no"];
    let save = "no";
    const ask = async (q:string) => q.startsWith("Provider")?"openai-compatible":q.startsWith("Base URL")?"http://127.0.0.1:1/v1":q.startsWith("API key")?"-":q.startsWith("Model ID")?"local-model":q.startsWith("Enable")?(q.includes("run-command")?"no":"yes"):q.startsWith("Save")?save:"";
    assert.equal(await runSetup(file, ask, () => {}), false);
    assert.equal(await readFile(file, "utf8"), source);
    answers.push("openai-compatible", "http://localhost:11434/v1", "-", "local-model", ...[...TOOL_NAMES].sort().map(n => n === "run-command" ? "no" : "yes"), "yes");
    save="yes";
    assert.equal(await runSetup(file, ask, () => {}), true);
    const config = await loadConfig(file);
    assert.equal(config.provider.type, "openai-compatible");
    assert.deepEqual(config.tools, {});
    assert.match(await readFile(join(directory,"run-command.toml"),"utf8"),/enabled = false/);
    assert.equal(config.agent?.max_decisions, 7);
    assert.match(await readFile(file, "utf8"), /# budget\nmax_decisions = 7/);
    const backupRoot=join(directory,"app","temp");
    const backups=await readdir(backupRoot);
    assert.ok((await Promise.all(backups.map(name=>readFile(join(backupRoot,name),"utf8")))).includes(source));
    const codex = setupText(await readFile(file, "utf8"), { ...config, provider: { type: "codex" } });
    assert.doesNotMatch(codex, /base_url\s*=/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("setup rejects concurrent edits and interrupted input without overwriting settings", async () => {
  const directory = await mkdtemp(join(tmpdir(), "augment-setup-"));
  const file = join(directory, "augment.toml");
  try {
    await writeFile(file, "[provider]\n");
    await assert.rejects(runSetup(file, async () => { throw new Error("cancel"); }, () => {}), /cancel/);
    await assert.rejects(runSetup(file, async question => {
      if (question.startsWith("Save")) { await writeFile(file, "# concurrent\n"); return "yes"; }
      return "";
    }, () => {}), /changed during setup/);
    assert.equal(await readFile(file, "utf8"), "# concurrent\n");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("HTTP provider handles decisions, modes, usage, and failures without Codex or leaking secrets", async () => {
  const requests: any[] = [];
  let reply: any = { kind: "tool", tool: "web_search", arguments: {query:"hello"}, message: "" };
  let status = 200;
  let finish = "stop";
  const server = createServer(async (req, res) => {
    let text = ""; for await (const chunk of req) text += chunk;
    requests.push({ path: req.url, auth: req.headers.authorization, ...JSON.parse(text) });
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "secret-test-key", choices: [{ finish_reason: finish, message: { content: JSON.stringify(reply.kind==="tool"?{action:{kind:reply.kind,tool:reply.tool,arguments:reply.arguments}}:reply) } }], usage: { prompt_tokens: 10, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 3 } } }));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address() as { port: number };
  const old = process.env.AUGMENT_TEST_API_KEY;
  process.env.AUGMENT_TEST_API_KEY = "secret-test-key";
  try {
    const provider = createProvider({ type: "openai-compatible", model: "fixture", base_url: `http://127.0.0.1:${address.port}/v1`, api_key_env: "AUGMENT_TEST_API_KEY" }, harnesses);
    assert.ok(provider instanceof HttpProvider);
    let usage: unknown;
    const input = { instructions: "test", history: [], tools: [{name:"web_search",description:"Synthetic",parameters:{type:"object",properties:{query:{type:"string"}},required:["query"],additionalProperties:false}}], onUsage: (value: unknown) => { usage = value; } };
    assert.deepEqual(await provider.next(input), { kind: "tool", tool: "web_search", arguments: { query: "hello" } });
    assert.deepEqual(usage, { input: 10, output: 4, cachedInput: 3 });
    assert.equal(requests[0].path, "/v1/chat/completions");
    assert.equal(requests[0].auth, "Bearer secret-test-key");
    assert.doesNotMatch(JSON.stringify(requests[0].messages), /secret-test-key/);
    reply = { kind: "reply", message: "summary", tool: "", arguments: "{}" };
    assert.deepEqual(await provider.next({ ...input, mode: "compaction" }), { kind: "reply", message: "summary" });
    assert.match(requests.at(-1).messages[0].content, /^compact /);
    for (const mode of ["dream"] as const) {
      reply = { items: [] };
      assert.equal((await provider.next({ ...input, mode })).kind, "reply");
      assert.match(requests.at(-1).messages[0].content, /^memory /);
    }
    finish = "length";
    await assert.rejects(provider.next(input), /incomplete/);
    finish = "stop"; reply = { kind: "tool", tool: "run-command", arguments: "invalid" };
    await assert.rejects(provider.next(input), /invalid/);
    status = 429;
    await assert.rejects(provider.next(input), error => /429/.test(String(error)) && !String(error).includes("secret-test-key"));
    delete process.env.AUGMENT_TEST_API_KEY;
    const before = requests.length;
    await assert.rejects(provider.ready!(), /environment variable/);
    assert.equal(requests.length, before);
  } finally {
    if (old === undefined) delete process.env.AUGMENT_TEST_API_KEY; else process.env.AUGMENT_TEST_API_KEY = old;
    server.close(); await once(server, "close");
  }
});
