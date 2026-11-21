import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { restartCommand } from '../../app/restart.ts';

const known = ['augment-a2a-forward.service', 'augment-basalt-forward.service', 'augment-a2a.service', 'augment-webui.service', 'augment.service'];
const fake = String.raw`#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.RESTART_CALLS, JSON.stringify(args)+'\n');
const state = JSON.parse(fs.readFileSync(process.env.RESTART_STATE, 'utf8'));
const cmd = args[2], unit = args.at(-1);
if (state.managerFailure) { console.error('fixture user bus unavailable'); process.exit(1); }
if (cmd === 'list-unit-files') console.log(Object.entries(state.units).filter(([,v])=>!v.loadedOnly).map(([u,v])=>u+' '+(v.enabled ?? 'enabled')).join('\n'));
else if (cmd === 'list-units') console.log(Object.entries(state.units).map(([u,v])=>u+' loaded '+v.active+' running fixture').join('\n'));
else if (cmd === 'show') {
 const v=state.units[unit];
 console.log('LoadState='+(v.load ?? 'loaded')+'\nActiveState='+v.active+'\nInvocationID='+(v.id ?? 'old'));
} else if (cmd === 'try-restart') {
 const v=state.units[unit];
 if (v.fail) { console.error('fixture restart failed'); process.exit(1); }
 if (!v.unchanged) v.id='new';
 if (v.race) v.active='inactive';
 if (v.verifyFail) v.active='failed';
 fs.writeFileSync(process.env.RESTART_STATE,JSON.stringify(state));
} else { console.error('unsafe/unexpected call'); process.exit(2); }
`;
async function fixture(units: Record<string, object>, body: (invoke: (args?: string[]) => ReturnType<typeof spawnSync>, calls: () => Promise<string[][]>, root: string) => Promise<void>, extra = {}) {
  const root = await mkdtemp(join(tmpdir(), 'augment-restart-'));
  try {
    const bin = join(root, 'bin'), state = join(root, 'state.json'), callFile = join(root, 'calls.jsonl');
    await mkdir(bin); await writeFile(join(bin, 'systemctl'), fake, { mode: 0o700 });
    await writeFile(state, JSON.stringify({ units, ...extra })); await writeFile(callFile, '');
    const invoke = (args = ['restart']) => spawnSync(process.execPath, [resolve('app/cli.ts'), ...args], {
      encoding: 'utf8', timeout: 20_000,
      env: { ...process.env, PATH: bin, RESTART_STATE: state, RESTART_CALLS: callFile, AUGMENT_DATA_DIR: join(root, 'uncreated-data') },
    });
    const calls = async () => (await readFile(callFile, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    await body(invoke, calls, root);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('actual CLI restarts exact discovered runtime units, including installer and loaded-only service; leaves unrelated process alive', async () => {
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  try {
    await fixture(Object.fromEntries([...known, 'augment-a2a-offline-fixture.service', 'augment-other.service', 'inference.service'].map(u => [u, { active: 'active', loadedOnly: u === 'augment.service' }])), async (invoke, calls, root) => {
      const result = invoke(); assert.equal(result.status, 0, String(result.stdout) + result.stderr);
      assert.match(String(result.stdout), /Restarted 5 Augment user service\(s\)/);
      assert.match(String(result.stdout), /NOT restarted/);
      const actual = await calls();
      assert(actual.every(a => a[0] === '--user' && a[1] === '--no-pager'));
      assert.deepEqual(actual.filter(a => a[2] === 'try-restart').map(a => a.at(-1)), known);
      assert(actual.every(a => ['list-unit-files', 'list-units', 'show', 'try-restart'].includes(a[2])));
      assert(actual.every(a => !a.some(x => x.includes('*'))));
      await assert.rejects(readFile(join(root, 'uncreated-data/config/augment.toml')), /ENOENT/);
      process.kill(unrelated.pid!, 0); assert.equal(unrelated.exitCode, null);
    });
  } finally { unrelated.kill(); await new Promise<void>(r => unrelated.once('exit', () => r())); }
});

test('stopped, failed, masked and absent services are never started; active disabled services can be restarted', async () => {
  await fixture({
    'augment.service': { active: 'inactive', enabled: 'enabled' },
    'augment-webui.service': { active: 'failed', enabled: 'disabled' },
    'augment-a2a.service': { active: 'inactive', load: 'masked', enabled: 'masked' },
    'augment-a2a-forward.service': { active: 'active', enabled: 'disabled' },
  }, async (invoke, calls) => {
    const result = invoke(); assert.equal(result.status, 0, String(result.stdout));
    assert.deepEqual((await calls()).filter(a => a[2] === 'try-restart').map(a => a.at(-1)), ['augment-a2a-forward.service']);
    assert.match(String(result.stdout), /Skipped augment.service/);
  });
});

for (const mode of ['fail', 'unchanged', 'verifyFail', 'race']) test(`actual CLI reports nonzero for ${mode} and still attempts other running services`, async () => {
  await fixture({ 'augment-a2a.service': { active: 'active', [mode]: true }, 'augment-webui.service': { active: 'active' } }, async (invoke, calls) => {
    const result = invoke(); assert.equal(result.status, 1, String(result.stdout));
    assert.match(String(result.stdout), /Failed augment-a2a.service/);
    assert.match(String(result.stdout), /Restarted augment-webui.service/);
    assert.equal((await calls()).filter(a => a[2] === 'try-restart').length, 2);
  });
});

test('no installed services is an honest nonzero no-op', async () => {
  await fixture({}, async (invoke, calls) => {
    const result = invoke(); assert.equal(result.status, 1); assert.match(String(result.stdout), /nothing restarted/);
    assert.equal((await calls()).length, 2);
  });
});
test('all installed services stopped returns nonzero without starting any', async () => {
  await fixture({ 'augment.service': { active: 'inactive' } }, async (invoke, calls) => {
    const result = invoke(); assert.equal(result.status, 1); assert.match(String(result.stdout), /nothing restarted/);
    assert(!(await calls()).some(a => a[2] === 'try-restart'));
  });
});
test('missing systemctl executable returns nonzero rather than pretending success', async () => {
  await fixture({}, async (invoke, calls, root) => {
    await rm(join(root, 'bin/systemctl'));
    const result = invoke(); assert.equal(result.status, 1); assert.match(String(result.stdout), /systemctl unavailable/);
    assert.deepEqual(await calls(), []);
  });
});
test('unavailable user manager is nonzero with no mutation', async () => {
  await fixture({}, async (invoke, calls) => {
    const result = invoke(); assert.equal(result.status, 1); assert.match(String(result.stdout), /fixture user bus unavailable/);
    assert.equal((await calls()).length, 1);
  }, { managerFailure: true });
});
test('help and invalid command options never contact systemd', async () => {
  await fixture({}, async (invoke, calls) => {
    const help = invoke(['restart', '--help']); assert.equal(help.status, 0); assert.match(String(help.stdout), /augment restart/);
    for (const args of [['restart', '--demo'], ['restart', '--model', 'x'], ['restart', '--recent', ''], ['restart', 'extra']]) {
      const result = invoke(args); assert.equal(result.status, 1, String(result.stdout) + result.stderr);
    }
    assert.deepEqual(await calls(), []);
  });
});
test('unsupported platforms fail without executing systemctl', () => {
  const output: string[] = [];
  assert.equal(restartCommand({ platform: 'win32', run: () => { throw Error('must not run'); }, log: s => output.push(s) }), false);
  assert.match(output.join('\n'), /requires Linux/);
});
test('incomplete show response fails closed without restart', () => {
  const calls: string[][] = [];
  assert.equal(restartCommand({ platform: 'linux', log: () => {}, run: args => {
    calls.push(args);
    return args[0] === 'show' ? 'ActiveState=active\n' : 'augment.service enabled\n';
  } }), false);
  assert(!calls.some(a => a[0] === 'try-restart'));
});
