import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { runProcess } from "../../app/process.ts";
import {fixture} from './core-fixture.ts';

test("process output is capped and execution errors remain distinguishable", async () => {
  const f = await fixture();
  try {
    const result = await runProcess(process.execPath, ["-e", "process.stdout.write('a'.repeat(1000)); process.exitCode=3"], { cwd: f.root, outputLimit: 50 });
    assert.equal(result.exitCode, 3);
    assert.equal(result.stdout.length, 50);
    assert.equal(result.truncated, true);
    assert.deepEqual(result.output, { limit: 50, stdout: { total: 1000, omitted: 950 }, stderr: { total: 0, omitted: 0 } });
    await assert.rejects(runProcess(join(f.root, "not-an-executable"), [], { cwd: f.root }));
  } finally { await f.cleanup(); }
});

test("output metadata identifies each truncated stream and preserves the captured prefixes", async () => {
  const f = await fixture();
  try {
    const result = await runProcess(process.execPath, ["-e", "process.stdout.write('abcdef'); process.stderr.write('123456789');"], { cwd: f.root, outputLimit: 5 });
    assert.equal(result.exitCode, 0);
    assert.equal(result.truncated, true);
    assert.equal(result.stdout, "abcde");
    assert.equal(result.stderr, "12345");
    assert.deepEqual(result.output, { limit: 5, stdout: { total: 6, omitted: 1 }, stderr: { total: 9, omitted: 4 } });
    const complete = await runProcess(process.execPath, ["-e", "process.stdout.write('abcde'); process.stderr.write('123');"], { cwd: f.root, outputLimit: 5 });
    assert.equal(complete.truncated, false);
    assert.equal(complete.output, undefined);
  } finally { await f.cleanup(); }
});

test("stream decoding preserves UTF-8 characters split across chunks and counts omitted text", async () => {
  const f = await fixture();
  try {
    const result = await runProcess(process.execPath, ["-e", "process.stdout.write(Buffer.from([0xf0, 0x9f])); setTimeout(() => process.stdout.write(Buffer.from([0x98, 0x80, 0x61, 0x62])), 20);"], { cwd: f.root, outputLimit: 3 });
    assert.equal(result.stdout, "😀a");
    assert.deepEqual(result.output, { limit: 3, stdout: { total: 4, omitted: 1 }, stderr: { total: 0, omitted: 0 } });
  } finally { await f.cleanup(); }
});

test("process timeouts are reported without claiming success", async () => {
  const f = await fixture();
  try {
    const result = await runProcess(process.execPath, ["-e", "setTimeout(()=>{},10000)"], { cwd: f.root, timeoutMs: 100 });
    assert.equal(result.timedOut, true);
  } finally { await f.cleanup(); }
});
