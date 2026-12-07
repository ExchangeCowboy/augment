import test from 'node:test';
import {SKILL_LEARNING_COMMENTS} from '../../app/config-text.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';

// Also runs unchanged against the extracted/final installed product.
const product = resolve(process.env.AUGMENT_TEST_PRODUCT ?? new URL('../..', import.meta.url).pathname);
const cli = join(product, 'app/cli.ts');
function fixture(provider = '') {
  const dir = mkdtempSync(join(tmpdir(), 'augment-startup-'));
  const data = join(dir, 'data'); mkdirSync(join(data, 'config'), { recursive: true });
  writeFileSync(join(data, 'config/augment.toml'), `webui = true\n[provider]\n${provider}\n[onboarding]\nfirst_run = false\n[skill_learning]\nforeground = true\nbackground = true\n\n${SKILL_LEARNING_COMMENTS}`);
  const events = join(dir, 'events');
  const loader = join(dir, 'tripwire.mjs');
  writeFileSync(loader, `import { registerHooks } from 'node:module';
import { appendFileSync } from 'node:fs';
registerHooks({ load(url, context, next) {
  if (url.endsWith('/webui-lifecycle.ts')) {
    appendFileSync(${JSON.stringify(events)}, 'webui-load\\n');
    return {format:'module', shortCircuit:true, source:'export async function maybeStartWebUI(){throw new Error("WEBUI_TRIPWIRE");}'};
  }
  if (url.endsWith('/providers/index.ts')) return {format:'module', shortCircuit:true, source:
    'import { appendFileSync } from "node:fs"; export function createProvider(settings){appendFileSync('+${JSON.stringify(JSON.stringify(events))}+', JSON.stringify(settings)+"\\\\n"); throw new Error("PROVIDER_TRIPWIRE");}'};
  return next(url, context);
}});
`);
  function run(args: string[], trap = true, input = '/exit\n') {
    return spawnSync(process.execPath, [...(trap ? ['--import', loader] : []), cli, ...args], {
      env: { ...process.env, HOME: dir, AUGMENT_DATA_DIR: data, NO_COLOR: '1' }, input, encoding: 'utf8', timeout: 30000,
    });
  }
  return { dir, data, events, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
for (const args of [[], ['chat'], ['chat', '--prompt', 'hello'], ['chat', '--model', 'not-a-provider'], ['webui']]) {
  test(`unconfigured ${JSON.stringify(args)} exits before provider or WebUI`, () => {
    const f = fixture(); try {
      const p = f.run(args); assert.equal(p.status, 0, p.stderr);
      assert.match(p.stdout, /No model provider configured.*augment config/s);
      assert.equal(existsSync(f.events), false, existsSync(f.events) ? readFileSync(f.events, 'utf8') : '');
      assert.equal(existsSync(join(f.data, 'memory/history/default.json')), false);
    } finally { f.cleanup(); }
  });
}
for (const provider of ['type = "codex"', 'type = "openai-compatible"\nmodel = "offline"\nbase_url = "http://127.0.0.1:1/v1"', 'model = "legacy-codex-model"']) {
  test(`configured provider retained: ${provider}`, () => {
    const f = fixture(provider); try {
      const before = readFileSync(join(f.data, 'config/augment.toml'), 'utf8');
      const p = f.run([]); assert.equal(p.status, 1, p.stdout + p.stderr);
      assert.match(p.stderr, /PROVIDER_TRIPWIRE/); assert.doesNotMatch(p.stdout, /No model provider configured/);
      const events = readFileSync(f.events, 'utf8'); assert.doesNotMatch(events, /webui/);
      assert.match(events, /codex|offline|legacy-codex-model/);
      assert.equal(readFileSync(join(f.data, 'config/augment.toml'), 'utf8'), before);
    } finally { f.cleanup(); }
  });
}
test('model-free help, setup validation and offline demo remain usable', () => {
  const f = fixture(); try {
    rmSync(join(f.data, 'config/augment.toml'));
    const help = f.run(['--help']); assert.equal(help.status, 0, help.stderr); assert.match(help.stdout, /augment setup/);
    assert.equal(existsSync(join(f.data, 'config/augment.toml')), false);
    const setup = f.run(['setup']); assert.equal(setup.status, 1); assert.match(setup.stderr, /interactive terminal/);
    const demo = f.run(['chat', '--demo']); assert.equal(demo.status, 0, demo.stderr); assert.doesNotMatch(demo.stdout, /No model provider configured/);
    assert.equal(existsSync(f.events), false);
  } finally { f.cleanup(); }
});
test('stock defaults stay unconfigured across repeated launches', () => {
  const f = fixture(); try {
    rmSync(join(f.data, 'config/augment.toml'));
    for (let i=0;i<2;i++) {
      const p=f.run([]); assert.equal(p.status,0,p.stderr); assert.match(p.stdout,/No model provider configured.*augment config/s);
    }
    assert.equal(existsSync(f.events),false);
  } finally { f.cleanup(); }
});
test('configured HTTP provider completes actual prompt and terminal turns against offline loopback fixture', async () => {
  const requests: any[]=[];
  const server=createServer(async (req,res)=>{
    let body=''; for await (const chunk of req) body+=chunk;
    requests.push(JSON.parse(body));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({kind:'reply',message:'offline startup fixture reply',tool:'',arguments:''})}}]}));
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const port=(server.address() as {port:number}).port;
  const f=fixture(`type = "openai-compatible"\nmodel = "offline-fixture"\nbase_url = "http://127.0.0.1:${port}/v1"`);
  try {
    for (const args of [['chat','--prompt','offline hello'], ['chat']]) {
      const child=spawn(process.execPath,[cli,...args],{env:{...process.env,HOME:f.dir,AUGMENT_DATA_DIR:f.data,NO_COLOR:'1'},stdio:['pipe','pipe','pipe']});
      let output='',errors=''; child.stdout.on('data',b=>output+=b); child.stderr.on('data',b=>errors+=b);
      child.stdout.on('data',()=>{if(args.length===1&&output.includes('offline startup fixture reply'))child.stdin.end('/exit\n');});
      child.stdin.write('offline hello\n'); if(args.length>1)child.stdin.end();
      const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
      const [code]=await once(child,'exit'); clearTimeout(timer);
      assert.equal(code,0,output+errors); assert.match(output,/offline startup fixture reply/); assert.doesNotMatch(output,/Web UI|No model provider configured/);
    }
    assert.equal(requests.length,2); assert.ok(requests.every(r=>r.model==='offline-fixture'));
  } finally { server.close(); f.cleanup(); }
});
test('explicit Codex still requires ChatGPT authentication (fake executable; no login/network)', () => {
  const f = fixture('type = "codex"'); try {
    const executable = join(f.dir, 'codex');
    writeFileSync(executable, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HOME/codex-calls"\necho "Not logged in" >&2\nexit 1\n', {mode:0o755});
    const p = spawnSync(process.execPath, [cli, 'chat'], { env: { ...process.env, HOME:f.dir, AUGMENT_DATA_DIR:f.data, AUGMENT_CODEX_BIN:executable, NO_COLOR:'1' }, input:'/exit\n', encoding:'utf8', timeout:30000 });
    assert.equal(p.status, 1, p.stdout + p.stderr);
    assert.match(readFileSync(join(f.dir, 'codex-calls'),'utf8'), /login status/);
    assert.doesNotMatch(p.stdout, /No model provider configured/);
    assert.match(p.stderr, /login|ChatGPT/i);
  } finally { f.cleanup(); }
});
