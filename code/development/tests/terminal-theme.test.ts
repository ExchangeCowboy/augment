import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig, parseConfig } from "../../app/config.ts";
import { ConsoleUI } from "../../app/console.ts";
import { ConsoleDock } from "../../app/console-dock.ts";
import { accentCodes } from "../../app/terminal-theme.ts";

test("stock config and omitted accent default to Augment Blue", async () => {
  assert.equal((await loadConfig("config/augment.toml")).terminal?.accent, "#169CAC");
  assert.equal(parseConfig({terminal: {}}).terminal?.accent, "#169CAC");
  const ui = new ConsoleUI(false); ui.color = true;
  assert.equal(ui.paint("cyan", "cyan"), "\x1b[1;38;2;22;156;172mcyan\x1b[0m");
});

test("configured hex drives accent text, borders, status background and dock input", () => {
  const config = parseConfig({terminal: {accent: "#aB1234"}});
  const ui = new ConsoleUI(false, () => 80, config.terminal?.accent); ui.color = true;
  for (const style of ["cyan", "border"] as const) assert.equal(ui.paint("x", style), "\x1b[1;38;2;171;18;52mx\x1b[0m");
  const output: string[] = [];
  const dock = new ConsoleDock(text => output.push(text), () => ({columns:80,rows:24}), () => "status", () => true, ui.accent);
  dock.setInput("hello", 5);
  assert.ok(output.join("").includes("\x1b[48;2;171;18;52;30m"));
  assert.ok(output.join("").includes("\x1b[1;38;2;171;18;52m  YOU › hello"));
  ui.color = false; assert.equal(ui.paint("plain", "cyan"), "plain");
  const plain: string[] = [];
  new ConsoleDock(text => plain.push(text), () => ({columns:80,rows:24}), () => "status", () => false, ui.accent);
  assert.ok(!plain.join("").includes("38;2;")); assert.ok(!plain.join("").includes("48;2;"));
});

test("invalid colors and unknown terminal keys are rejected", () => {
  for (const accent of [null, 123, "cyan", "#fff", "#12345678", "#ggffff", "#123456\x1b[0m"]) {
    assert.throws(() => parseConfig({terminal: {accent}}), /six-digit hex/);
  }
  assert.throws(() => parseConfig({terminal: {other:true}}), /only accent/);
  assert.throws(() => accentCodes("bad"), /six-digit hex/);
});
