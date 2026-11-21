import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, access } from "node:fs/promises";
import { dataDirectory } from "../../app/paths.ts";
import { resolve } from "node:path";
import { runProcess } from "../../app/process.ts";
import { ConsoleUI } from "../../app/console.ts";

test("startup banner displays the spaced Augment identity", () => {
  const original = process.stdout.write;
  let output = "";
  const ui = new ConsoleUI(true, () => 110);
  ui.color = false;
  process.stdout.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof process.stdout.write;
  try { ui.banner("test model", ["run_command"]); }
  finally { process.stdout.write = original; ui.stop(); }
  assert.match(output, /A U G M E N T/);
  assert.doesNotMatch(output, /B\s*I\s*S\s*H\s*O\s*P/i);
});

test("Augment package, configuration and profiler use the product name", async () => {
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  assert.equal(pkg.name, "augment");
  await access("config/augment.toml");
  await access("identity/augment.md");
  await access("skills/augment-core-profiler/SKILL.md");
});

test("Augment data environment selects its own belongings directory", async () => {
  const before = process.env.AUGMENT_DATA_DIR;
  process.env.AUGMENT_DATA_DIR = "./testing-augment-branding";
  try { assert.equal(await dataDirectory(process.cwd()), resolve("./testing-augment-branding")); }
  finally {
    if (before === undefined) delete process.env.AUGMENT_DATA_DIR;
    else process.env.AUGMENT_DATA_DIR = before;
  }
});

test("Augment CLI help advertises the renamed command", async () => {
  const result = await runProcess(process.execPath, ["app/cli.ts", "--help"], { cwd: process.cwd() });
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /augment/);
  assert.match(result.stdout, /Augment/);
});
