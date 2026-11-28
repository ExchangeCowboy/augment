import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';

const product = resolve(process.env.AUGMENT_TEST_PRODUCT ?? new URL('../..', import.meta.url).pathname);
const app = join(product, 'app');
const { versionIdentity, ownerVersion } = await import(pathToFileURL(join(app, 'version.ts')).href);
const { ConsoleUI } = await import(pathToFileURL(join(app, 'console.ts')).href);
const numbered = process.env.AUGMENT_EXPECT_BUILD;
const title = process.env.AUGMENT_EXPECT_TITLE ?? (numbered ? `Augment v1 · Build ${numbered}` : 'Augment v1 · Source/dev · Build unassigned');

test('exact runtime identity and rendered startup line', () => {
  assert.equal(versionIdentity().title, title);
  let output = ''; const original = process.stdout.write;
  const ui = new ConsoleUI(true, () => 160); ui.color = false;
  process.stdout.write = ((x: any) => { output += String(x); return true; }) as typeof process.stdout.write;
  try { ui.banner('offline', []); } finally { process.stdout.write = original; ui.stop(); }
  assert.ok(output.includes(title), output);
});

test('owner command is local, exact and handles no model work', () => {
  const replies: string[] = [];
  assert.equal(ownerVersion('/version', (x: string) => replies.push(x)), true);
  assert.equal(replies[0], versionIdentity().details);
  assert.equal(ownerVersion('version', () => assert.fail()), false);
});

test('source checkout ignores stray installed metadata; unknown and invalid stamps are honest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'augment-version-'));
  try {
    const target = join(dir, 'app'); mkdirSync(target);
    copyFileSync(join(app, 'version-policy.json'), join(target, 'version-policy.json'));
    assert.equal(versionIdentity(target).title, 'Augment v1 · Build unknown (unstamped runtime)');
    writeFileSync(join(target, 'build-info.json'), '{}');
    assert.match(versionIdentity(target).title, /Build unknown/);
    writeFileSync(join(target, 'build-info.json'), JSON.stringify({schema:1, build:42, marketingVersion:'v1', stage:'', sourceCommit:'a'.repeat(40), sourceInputsSha256:'b'.repeat(64)}));
    assert.equal(versionIdentity(target).title, 'Augment v1 · Build 42');
    writeFileSync(join(dir, 'package.json'), '{}');
    assert.equal(versionIdentity(target).title, 'Augment v1 · Source/dev · Build unassigned');
  } finally { rmSync(dir, { recursive:true, force:true }); }
});

test('optional stage formats without extra spaces and matches absent/empty metadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'augment-stage-'));
  try {
    const target = join(dir, 'app'); mkdirSync(target);
    for (const stage of [undefined, '', 'Alpha']) {
      writeFileSync(join(target, 'version-policy.json'), JSON.stringify({marketingVersion:'v1', stage}));
      writeFileSync(join(target, 'build-info.json'), JSON.stringify({schema:1, build:1, marketingVersion:'v1', stage:stage ?? '', sourceCommit:'a'.repeat(40), sourceInputsSha256:'b'.repeat(64)}));
      assert.equal(versionIdentity(target).title, `Augment v1${stage ? ' '+stage : ''} · Build 1`);
    }
  } finally { rmSync(dir, {recursive:true, force:true}); }
});

for (const args of [['--version'], ['version'], ['chat','--prompt','/version']]) {
  test(`${args.join(' ')} skips config, auth, provider creation, admission and data writes`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'augment-version-cli-'));
    try {
      const loader = join(dir, 'trap.mjs');
      writeFileSync(loader, `import {registerHooks} from 'node:module';registerHooks({load(url,c,next){if(url.endsWith('/app/providers/index.ts'))return {format:'module',shortCircuit:true,source:'export function createProvider(){throw Error("PROVIDER_OR_AUTH_CALLED")}'};if(url.endsWith('/app/update-lifecycle.ts'))return {format:'module',shortCircuit:true,source:'export function updateAdmission(){throw Error("ADMISSION_CALLED")} export function gracefulChat(){throw Error("CHAT_CALLED")}'};return next(url,c);}});`);
      const data = join(dir, 'absent');
      const child = spawnSync(process.execPath, ['--import',loader,join(app,'cli.ts'),...args], {env:{...process.env,HOME:dir,AUGMENT_DATA_DIR:data,NO_COLOR:'1'},encoding:'utf8',timeout:30000});
      assert.equal(child.status,0,child.stdout+child.stderr);
      assert.equal(child.stdout, versionIdentity().details+'\n');
      assert.equal(existsSync(data),false);
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
}

test('actual owner chat /version prints identity without provider next or extra readiness/auth', async () => {
  const dir = mkdtempSync(join(tmpdir(),'augment-version-chat-'));
  try {
    const data = join(dir,'data'); mkdirSync(join(data,'config'),{recursive:true});
    writeFileSync(join(data,'config/augment.toml'),'[provider]\ntype = "codex"\n[onboarding]\nfirst_run = false\n');
    writeFileSync(join(data,'config/mods.toml'),'[mods]\nclock = false\na2a = false\n');
    const calls=join(dir,'calls'), loader=join(dir,'offline.mjs');
    writeFileSync(loader, `import {registerHooks} from 'node:module';registerHooks({load(url,c,next){if(url.endsWith('/app/providers/index.ts'))return {format:'module',shortCircuit:true,source:${JSON.stringify(`import {appendFileSync} from 'node:fs';export function createProvider(){appendFileSync(${JSON.stringify(calls)},'create\\n');return {ready(){appendFileSync(${JSON.stringify(calls)},'ready\\n')},next(){throw Error('INFERENCE_CALLED')}}}`)}};return next(url,c);}});`);
    const child = spawn(process.execPath,['--import',loader,join(app,'cli.ts'),'chat'],{env:{...process.env,HOME:dir,AUGMENT_DATA_DIR:data,NO_COLOR:'1'},stdio:['pipe','pipe','pipe']});
    let output='',errors='',sent=false,exited=false;
    child.stdout.on('data',x=>{
      output+=String(x);
      if(!sent && output.includes('/help for commands')) {sent=true;child.stdin.write('/version\n');}
      if(sent && !exited && output.split(title).length >= 3) {exited=true;child.stdin.end('/exit\n');}
    });
    child.stderr.on('data',x=>errors+=String(x));
    const timer=setTimeout(()=>child.kill('SIGKILL'),30000);
    const [code]=await once(child,'exit');clearTimeout(timer);
    assert.equal(code,0,output+errors);assert.equal(sent,true);assert.equal(exited,true);
    assert.equal(readFileSync(calls,'utf8'),'create\nready\n');
    assert.ok(output.includes(title));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
