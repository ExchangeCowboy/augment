import { RememberStore } from "../../mods/remember/store.ts";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { avatarMessage } from "../../app/avatar-protocol.ts";

test("avatar transport rejects malformed input without interpreting arbitrary objects", () => {
  assert.equal(avatarMessage('{"text":" hello "}'), 'hello');
  for (const value of ['null', '[]', '{"text":3}', '{"text":"  "}', 'not json', 'x'.repeat(65537)]) {
    assert.throws(() => avatarMessage(value));
  }
});

test("avatar stdio runs real harness with fake provider, fresh sessions and saved history", { timeout: 30000 }, async () => {
  const data = await mkdtemp(join(tmpdir(), 'augment-avatar-'));
  await (await import('../../app/paths.ts')).initializeData(resolve('.'),data);
  await writeFile(join(data,'config/mods.toml'),'[mods]\nload-skill=true\nrun-command=true\nremember=true\n');
  const child = spawn(process.execPath, [resolve('app/cli.ts'), '--demo', '--avatar-stdio', '--session', 'avatar-test'], {
    env: { ...process.env, AUGMENT_DATA_DIR: data }, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '', buffer = '', ready = 0;
  const events: { type: string; text?: string }[] = [];
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    await new Promise<void>((done, fail) => {
      const timeout = setTimeout(() => { child.kill(); fail(new Error('Avatar protocol timed out')); }, 20000);
      child.on('error', fail);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          let event;
          try { event = JSON.parse(line); } catch { fail(new Error(`Non-protocol output: ${line}`)); return; }
          events.push(event);
          if (event.type === 'ready') {
            ready++;
            child.stdin.write(JSON.stringify({ text: ready === 1 ? 'Run the harmless demo.' : ready === 2 ? '/new' : '/exit' }) + '\n');
          }
        }
      });
      child.on('exit', code => { clearTimeout(timeout); code === 0 ? done() : fail(new Error(stderr)); });
    });
    assert.equal(ready, 3);
    assert.ok(events.some(event => event.type === 'reply' && event.text?.includes('command runner works')));
    assert.ok(events.some(event => event.type === 'activity'));
    const db=new DatabaseSync(join(data,'memory/mainmemory.db'),{readOnly:true});const files=db.prepare('SELECT id FROM sessions').all().map(v=>String(v.id));db.close();
    assert.equal(files.length, 2);
    const histories = await Promise.all(files.map(name => new RememberStore(data).load(name)));
    assert.ok(histories.some(history => history.length === 0));
    assert.ok(histories.some(history => history.some((entry: { role: string }) => entry.role === 'user')));
  } finally { child.kill(); await rm(data, { recursive: true, force: true }); }
});
