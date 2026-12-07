import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { Agent } from "../../app/agent.ts";
import { Tools } from "../../app/tools.ts";
import type { Action, Entry, Event, Provider } from "../../app/types.ts";
import { loadGuidance, loadHarness, renderHarness } from "../../app/harness.ts";
import { applyPatch } from "../../mods/edit-file/tools/edit-file/apply-patch.ts";
import {fixture} from './core-fixture.ts';

const patch = (body: string) => `*** Begin Patch\n${body}\n*** End Patch`;

test("patches add, update multiple exact hunks, and delete files with compact results", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("load-skill", {name:"apply-patch-use"})).ok,true);
    assert.ok(tools.specs().some(tool => tool.name === "edit-file"));
    assert.equal((await tools.execute("edit-file", { patch: patch("*** Add File: nested/example.txt\n+first\n+middle\n+last") })).ok, true);
    assert.equal((await tools.execute("edit-file", { patch: patch("*** Update File: nested/example.txt\n@@\n-first\n+FIRST\n middle\n@@\n-last\n+LAST\n*** End of File") })).ok, true);
    assert.equal(await readFile(join(f.root, "nested/example.txt"), "utf8"), "FIRST\nmiddle\nLAST\n");
    const deleted = await tools.execute("edit-file", { patch: patch("*** Delete File: nested/example.txt") });
    assert.deepEqual(deleted, { ok: true, data: { files: [{ path: join("nested", "example.txt"), operation: "delete" }] } });
    assert.deepEqual(await readdir(join(f.root, "nested")), []);
  } finally { await f.cleanup(); }
});

test("invalid or ambiguous patches reject the entire batch before changing any file", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.root, "old.txt"), "same\nsame\n");
    for (const body of [
      "*** Add File: new.txt\n+new\n*** Update File: old.txt\n@@\n-absent\n+new",
      "*** Update File: old.txt\n@@\n-same\n+changed",
      "*** Add File: old.txt\n+overwrite",
      "*** Update File: missing.txt\n@@\n-old\n+new",
      "*** Add File: new.txt\n+new\n*** Delete File: new.txt",
      "*** Update File: old.txt\n@@\n+unanchored",
      "*** Add File: new.txt\nmalformed",
      "*** Update File: old.txt\n@@ symbol\n-same\n+changed",
    ]) {
      const result = await applyPatch(patch(body), f.root);
      assert.equal(result.ok, false);
      assert.deepEqual(result.data, { files: [] });
      assert.equal(await readFile(join(f.root, "old.txt"), "utf8"), "same\nsame\n");
      await assert.rejects(readFile(join(f.root, "new.txt")), /ENOENT/);
    }
    assert.equal((await applyPatch("invalid", f.root)).ok, false);
    assert.equal((await applyPatch("x".repeat(100001), f.root)).ok, false);
  } finally { await f.cleanup(); }
});

test("patch updates preserve Unicode, BOM, CRLF, and absent final newlines", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.root, "unicode.txt"), "\uFEFFfirst\r\n世界 😀\r\nlast");
    assert.equal((await applyPatch(patch("*** Update File: unicode.txt\n@@\n first\n-世界 😀\n+世界 🌟\n last"), f.root)).ok, true);
    assert.equal(await readFile(join(f.root, "unicode.txt"), "utf8"), "\uFEFFfirst\r\n世界 🌟\r\nlast");
    assert.deepEqual((await readdir(f.root)).filter(name => name.includes("augment-patch")), []);
    for (const text of ["a\r\nb\n", "a\0b", Buffer.from([0xff, 0xfe])]) {
      await writeFile(join(f.root, "unsupported.txt"), text);
      const before = await readFile(join(f.root, "unsupported.txt"));
      assert.equal((await applyPatch(patch("*** Update File: unsupported.txt\n@@\n-a\n+new"), f.root)).ok, false);
      assert.deepEqual(await readFile(join(f.root, "unsupported.txt")), before);
    }
  } finally { await f.cleanup(); }
});

test("patch dispatch validates arguments, disabled tools, and custom skills and protected personality targets", async () => {
  const f = await fixture();
  try {
    const tools = new Tools({ skills: f.skills, cwd: f.root });
    assert.equal((await tools.execute("load-skill", {name:"apply-patch-use"})).ok,true);
    for (const args of [{}, { patch: "" }, { patch: 1 }, { patch: "test", other: true }]) assert.equal((await tools.execute("edit-file", args)).ok, false);
    for (const path of ["identity/soul.md", "memory/memory.md", "../escape.txt"]) {
      assert.equal((await tools.execute("edit-file", { patch: patch(`*** Add File: ${path}\n+new`) })).ok, false, path);
    }
    const disabled = new Tools({ skills: f.skills, cwd: f.root, settings: { apply_patch: false } });
    assert.ok(!disabled.specs().some(tool => tool.name === "edit-file"));
    assert.equal((await disabled.execute("edit-file", { patch: patch("*** Add File: new.txt\n+new") })).ok, false);
    await assert.rejects(readFile(join(f.root, "new.txt")), /ENOENT/);
  } finally { await f.cleanup(); }
});

test("patches reject directory links and report completed files on a later write failure", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.root, "real"));
    await symlink(join(f.root, "real"), join(f.root, "linked"), process.platform === "win32" ? "junction" : "dir");
    assert.equal((await applyPatch(patch("*** Add File: linked/file.txt\n+new"), f.root)).ok, false);
    assert.deepEqual(await readdir(join(f.root, "real")), []);
    const result = await applyPatch(patch("*** Add File: parent\n+file\n*** Add File: parent/child.txt\n+new"), f.root);
    assert.equal(result.ok, false);
    assert.deepEqual(result.data, { files: [{ path: "parent", operation: "add" }] });
    assert.match(result.error!, /partial changes/);
  } finally { await f.cleanup(); }
});

test("the agent edits through apply_patch and receives compact evidence without a shell call", async () => {
  const f = await fixture();
  try {
    let decisions = 0;
    const events: Event[] = [];
    const provider: Provider = { async next(input) {
      assert.ok(input.instructions.includes(`Node executable: ${process.execPath}`));
      if (decisions++ === 0) return {kind:"tool",tool:"load-skill",arguments:{name:"apply-patch-use"}};
      if (decisions === 2) return { kind: "tool", tool: "edit-file", arguments: { patch: patch("*** Add File: example.txt\n+done") } };
      assert.deepEqual(JSON.parse(input.history.at(-1)!.content), { name: "edit-file", ok: true, data: { files: [{ path: "example.txt", operation: "add" }] } });
      return { kind: "reply", message: "Edited." };
    } };
    assert.equal(await new Agent({ provider, tools: new Tools({ skills: f.skills, cwd: f.root }), personality: "Test.", onEvent: event => events.push(event) }).run("Edit"), "Edited.");
    assert.equal(await readFile(join(f.root, "example.txt"), "utf8"), "done\n");
    assert.equal(events.filter(event => event.type === "tool_requested").length, 2);
    assert.ok(!events.some(event => "name" in event && event.name === "run-command"));
  } finally { await f.cleanup(); }
});

test("full patch guide is delivered on demand while normal requests carry only compact tool syntax", async () => {
  const f = await fixture();
  try {
    // The guide is read directly from the enabled edit-file package.
    const harness = await loadHarness("app/prompts/harness.md");
    let decisions = 0;
    const provider: Provider = { async next(input) {
      const rendered = renderHarness(harness, input);
      if (decisions++ === 0) {
        assert.doesNotMatch(rendered, /Example patch value|const count = 1/);
        assert.match(rendered, /apply-patch-use/);
        assert.match(rendered, /bare @@ hunks/);
        return { kind: "tool", tool: "load-skill", arguments: { name: "apply-patch-use" } };
      }
      assert.match(rendered, /Example patch value/);
      if (decisions === 2) return { kind: "tool", tool: "edit-file", arguments: { patch: patch("*** Add File: reference.txt\n+done") } };
      return { kind: "reply", message: "Edited with the reference." };
    } };
    assert.equal(await new Agent({ provider, tools: new Tools({ skills: f.skills, cwd: f.root }), personality: "Test." }).run("Edit a file"), "Edited with the reference.");
    assert.equal(await readFile(join(f.root, "reference.txt"), "utf8"), "done\n");
  } finally { await f.cleanup(); }
});
