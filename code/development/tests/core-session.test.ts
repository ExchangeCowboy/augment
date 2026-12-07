import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Agent } from "../../app/agent.ts";
import { Tools } from "../../app/tools.ts";
import { Sessions } from "../../app/session.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import { RememberStore } from "../../mods/remember/store.ts";
import {fixture} from './core-fixture.ts';

test("sessions persist real tool evidence and reject path traversal", async () => {
  const f = await fixture();
  try {
    const sessions = new Sessions(join(f.root, "sessions"),new RememberStore(f.root));
    const history = [{ role: "user" as const, content: "Hello" }, { role: "tool" as const, content: '{"ok":false}' }];
    await sessions.save("test", history);
    await sessions.save("test", history);
    assert.equal((await sessions.load("test")).length,history.length);assert.match((await sessions.load("test"))[1].content,/Payload omitted/);
    assert.deepEqual(await sessions.load("new"), []);
    assert.throws(() => sessions.path("../escape"));
    await assert.rejects(readdir(join(f.root,"sessions")),/ENOENT/);
  } finally { await f.cleanup(); }
});

test("relaunch starts empty despite the same label, while prior transcripts stay intact", async () => {
  const f = await fixture();
  try {
    const sessions = new Sessions(join(f.root, "sessions"),new RememberStore(f.root));
    const prior = [{ role: "user" as const, content: "Old conversation must not reach the model." }];
    await sessions.save("default", prior);
    const first = await sessions.start("default");
    const current = [{ role: "user" as const, content: "Previous launch." }];
    await sessions.save(first.name, current);
    const second = await sessions.start("default");
    assert.notEqual(first.name, second.name);
    assert.deepEqual(second.history, []);
    assert.deepEqual(await sessions.load(second.name), []);
    assert.deepEqual(await sessions.load(first.name), current);
    assert.deepEqual(await sessions.load("default"), prior);
    const provider: Provider = { async next(input) {
      assert.deepEqual(input.history, [{ role: "user", content: "Fresh hello" }]);
      return { kind: "reply", message: "Fresh reply" };
    } };
    const agent = new Agent({ personality: "Test behavior instructions.", provider, tools: new Tools({ skills: f.skills, cwd: f.root }), history: second.history });
    await agent.run("Fresh hello");
    assert.equal(agent.history.length, 2);
  } finally { await f.cleanup(); }
});
