import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { ConsoleUI } from "../../app/console.ts";
import { activityLine, activityBlock, displayWidth, fitLine } from "../../app/terminal-layout.ts";
import { ConsoleDock, inputViewport, sessionStatus } from "../../app/console-dock.ts";
import { ConsoleInput } from "../../app/console-input.ts";
import { CONTEXT_LIMIT, WorkingContext, contextSize } from "../../app/context.ts";
import {print} from './core-fixture.ts';
import {wrapStyledLines} from '../../app/terminal-layout.ts';

test('styled wrapping keeps per-span SGR semantics and resets each independently painted row',()=>{
  const rows=wrapStyledLines('\x1b[31mred words \x1b[1;34mblue words\x1b[0m plain',10);
  assert.deepEqual(rows.map(row=>row.replace(/\x1b\[[0-9;:]*m/g,'')),['red words','blue','words','plain']);
  assert.match(rows[0],/^\x1b\[31mred words\x1b\[0m$/);
  assert.match(rows[1],/\x1b\[1;34mblue/);
  assert.match(rows[2],/\x1b\[1;34mwords/);
  assert.ok(rows.every(row=>row.endsWith('\x1b[0m')));
  assert.deepEqual(wrapStyledLines('world 漢字 e\u0301 hello',8),['world','漢字 e\u0301','hello']);
});

test('dock keeps SGR in both wrapped retained rows and host scrollback',()=>{
 let output='';const dock=new ConsoleDock(text=>output+=text,()=>({rows:12,columns:30}),()=>'',()=>true);
 dock.print('\x1b[31mCOLORED '+ 'long words '.repeat(8)+'\x1b[0m\n');
 assert.ok([...dock.rendered.values()].some(row=>row.includes('\x1b[31m')));
 output='';dock.print('plain\n'.repeat(15));
 assert.match(output,/\x1b\[31mCOLORED/);
 dock.scroll(1000);assert.ok([...dock.rendered.values()].some(row=>row.includes('\x1b[31mCOLORED')));
 dock.close();
});

test("console command goals are brief single-line labels in both output modes", () => {
  for (const interactive of [false, true]) {
    const stream = interactive ? process.stdout : process.stderr;
    const original = stream.write;
    let output = "";
    const ui = new ConsoleUI(interactive);
    ui.color = false;
    ui.waiting = () => {};
    stream.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof stream.write;
    try {
      ui.event({ type: "tool_requested", name: "run-command", goal: "\x1b[31mget\n files\t in directory\x1b[0m" });
      ui.event({ type: "tool_result", name: "run-command", goal: "get files in directory", result: { ok: true } });
      assert.equal(output.split("run-command : get files in directory").length - 1, 2);
      assert.ok(!output.includes("\x1b"));
      output = "";
      ui.event({ type: "tool_requested", name: "run-command", goal: "a".repeat(150) });
      const unwrapped = output.replace(/\n\s*/g, "");
      assert.ok(unwrapped.includes("run-command :"));
      assert.ok(unwrapped.includes("a".repeat(120)));
      assert.ok(!unwrapped.includes("a".repeat(121)));
      output = "";
      ui.event({ type: "tool_requested", name: "run-command" });
      assert.ok(output.includes("run-command"));
      assert.ok(!output.includes("run-command :"));
    } finally { stream.write = original; ui.stop(); }
  }
});

test("activity redraw stays on one terminal row, including wide text and narrow or resized terminals", () => {
  for (const columns of [2, 8, 20, 40, 80, 140]) {
    const line = activityLine("Running run-command : inspect 世界 👨‍👩‍👧‍👦 " + "long-directory/".repeat(10), "1234.5", "|", columns);
    assert.ok(displayWidth(line) < columns);
    assert.ok(!line.includes("\n"));
    if (columns >= 20) assert.ok(line.endsWith("1234.5s"));
  }
  assert.equal(displayWidth("世界"), 4);
  assert.equal(displayWidth("e\u0301"), 1);
  assert.equal(displayWidth("👨‍👩‍👧‍👦"), 2);
  assert.equal(fitLine("世界 hello", 5), "世界…");
});

test("live activity switches between narrow and two-row layouts with honest phase labels", () => {
  for (const columns of [8, 25, 41, 42, 80, 140]) {
    const lines = activityBlock("Running #01 run-command : inspect 世界 " + "long-path/".repeat(20), "123.4", 5, 1, columns);
    assert.equal(lines.length, columns < 42 ? 1 : 2);
    assert.ok(lines.every(line => displayWidth(line) < columns));
    if (columns >= 42) assert.ok(lines[0].includes("EXECUTING"));
  }
  assert.ok(activityBlock("Thinking", "1.0", 0, 0, 80)[0].includes("THINKING"));
  assert.ok(activityBlock("Compacting context", "1.0", 0, 0, 80)[0].includes("COMPACTING"));
});

test("bottom status abbreviates model and sums session tokens without double counting cached input", () => {
  const runs = [{ startedAt: "test", elapsedMs: 1, failed: false, calls: [{ mode: "decision" as const, elapsedMs: 1, failed: false, input: 13122, cachedInput: 9088, output: 30 }] }];
  const bar = sessionStatus("gpt-6.1-sol", runs, 79);
  assert.ok(bar.includes("6.1-sol"));
  assert.ok(bar.includes("IN 13.1k"));
  assert.ok(bar.includes("CACHE 9.1k"));
  assert.ok(bar.includes("OUT 30"));
  assert.ok(sessionStatus("gpt-6.1-sol", [...runs, ...runs], 79).includes("IN 26.2k"));
  assert.ok(sessionStatus("Codex default", [], 79).includes("Codex default"));
  assert.ok(sessionStatus("model", [{ ...runs[0], calls: [{ ...runs[0].calls[0], input: null }] }], 79).includes("IN ?"));
  assert.ok(displayWidth(sessionStatus("gpt-6.1-sol", runs, 39)) <= 39);
});

test("input wraps into three visible rows with its cursor and graphemes intact", () => {
  const text = "世界 😀 " + "long-input/".repeat(12);
  for (const cursor of [0, 2, text.length - 10, text.length]) {
    const view = inputViewport(text, cursor, 25);
    assert.ok(view.lines.length <= 3);
    assert.ok(view.lines.every(line => displayWidth(line) <= 25));
    assert.ok(view.cursor < 25);
    assert.ok(view.cursorRow >= 0 && view.cursorRow < 3);
    assert.ok(!view.lines.join("").includes("\ufffd"));
  }
  assert.ok(inputViewport(text, 0, 25).lines[0].startsWith("世界"));
  assert.deepEqual(inputViewport("abcdefghijkl", 12, 5), { lines: ["abcde", "fghij", "kl"], cursor: 2, cursorRow: 2 });
  assert.deepEqual(inputViewport("abcdefghijklmno", 15, 5), { lines: ["fghij", "klmno", ""], cursor: 0, cursorRow: 2 });
  assert.deepEqual(inputViewport("abcd世界", 4, 5), { lines: ["abcd", "世界"], cursor: 0, cursorRow: 1 });
});

test("dock reserves footer rows, retains history for paging, redraws on resize, and restores terminal state", () => {
  let output = "", rows = 24, columns = 80;
  const dock = new ConsoleDock(text => { output += text; }, () => ({ rows, columns }), () => "6.1-sol IN 1k CACHE 0 OUT 10", () => false);
  assert.ok(!output.includes("\x1b[1;20r"));
  assert.ok(output.includes("\x1b[21;1H"));
  assert.ok(output.includes("\x1b[22;1H"));
  assert.ok(output.includes("\x1b[23;1H"));
  assert.ok(output.includes("\x1b[24;1H"));
  for (let i = 0; i < 60; i++) dock.print(`History ${i}\n`);
  dock.setInput("typed question", 5);
  dock.page(1);
  assert.ok(dock.offset > 0);
  assert.equal(dock.input, "typed question");
  dock.page(-1);
  assert.equal(dock.offset, 0);
  assert.equal(dock.history.length, 60);
  dock.showActivity(["Thinking", "Current goal"]);
  assert.ok(output.includes("\x1b[19;1H"));
  rows = 18; columns = 60; dock.resize();
  assert.ok(output.includes("\x1b[12;1H"));
  assert.ok(output.includes("\x1b[15;1H"));
  assert.ok(output.includes("\x1b[17;1H"));
  dock.close();
  assert.equal(dock.active, false);
  assert.ok(output.endsWith("\x1b[r\x1b[18;1H"));
});

test("long replies remain browsable without incoming output moving the reading viewport", () => {
  let output = "";
  const dock = new ConsoleDock(text => { output += text; }, () => ({ rows: 24, columns: 80 }), () => "status", () => false);
  assert.doesNotMatch(output, /\x1b\[\?1000h\x1b\[\?1006h/);
  dock.print(Array.from({ length: 300 }, (_, i) => `File line ${i}`).join("\n") + "\n");
  dock.setInput("draft 漢字", 8);
  dock.scroll(3);
  dock.page(1);
  output = "";
  dock.print("More output\n");
  assert.equal(dock.offset, 22);
  assert.doesNotMatch(output, /File line|More output/);
  dock.scroll(10000);
  assert.match(output, /File line 0\b/);
  assert.equal(dock.input, "draft 漢字");
  dock.scroll(-10000);
  assert.equal(dock.offset, 0);
  assert.match(output, /More output/);
  dock.close();
  assert.match(output, /\x1b\[\?1000l\x1b\[\?1006l/);
});

test("mouse reports never enter readline text, including split reports and UTF-8 input", async () => {
  const directions: number[] = [];
  const input = new ConsoleInput(direction => directions.push(direction));
  let text = "";
  input.on("data", chunk => { text += chunk.toString(); });
  input.write("draft\x1b");
  input.write("[<64;10;");
  input.write("5M\x1b[<65;10;5M\x1b[<0;10;5M\x1b[<0;10;5m");
  input.write("\x1b[5~\x1b[6~");
  const unicode = Buffer.from("漢字");
  input.write(unicode.subarray(0, 2));
  input.write(unicode.subarray(2));
  input.write("\x1b");
  await new Promise(resolve => setTimeout(resolve, 70));
  input.end();
  assert.deepEqual(directions, [1, -1]);
  assert.equal(text, "draft\x1b[5~\x1b[6~漢字\x1b");
});

test("dock status background matches the bright cyan identity color", () => {
  let output = "";
  const dock = new ConsoleDock(text => { output += text; }, () => ({ rows: 24, columns: 80 }), () => "status", () => true);
  assert.ok(output.includes("\x1b[48;2;22;156;172;30m"));
  assert.ok(!output.includes("\x1b[44;97m"));
  output = "";
  dock.setInput("x".repeat(150), 150);
  assert.ok(output.includes("\x1b[24;17H"));
  dock.close();
});

test("TTY tool activity is replaced in place and stop clears all live rows", () => {
  const descriptor = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
  const original = process.stdout.write;
  const term = process.env.TERM;
  process.env.TERM = "xterm";
  let output = "";
  const ui = new ConsoleUI(true, () => 80);
  ui.color = true;
  Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true });
  process.stdout.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof process.stdout.write;
  try {
    ui.begin();
    ui.event({ type: "tool_requested", name: "run-command", goal: "Check the workspace" });
    assert.equal(ui.liveRows, 2);
    ui.event({ type: "tool_result", name: "run-command", goal: "Check the workspace", result: { ok: true, data: { exitCode: 0 } } });
    ui.reply("Completed.");
    assert.equal(ui.liveRows, 0);
    assert.equal(ui.timer, undefined);
    assert.ok(output.includes("\x1b[1A"));
    assert.ok(output.includes("\x1b[2K"));
    assert.ok(!output.includes("↳ 01"));
    assert.ok(output.includes("✓ 01"));
    assert.ok(output.includes("\x1b[1;38;2;22;156;172m"));
    assert.ok(!output.includes("\x1b[1;95m"));
  } finally {
    ui.stop(); process.stdout.write = original;
    if (descriptor) Object.defineProperty(process.stdout, "isTTY", descriptor);
    else Reflect.deleteProperty(process.stdout, "isTTY");
    if (term === undefined) delete process.env.TERM; else process.env.TERM = term;
  }
});

test("richer scrolling console wraps panels without dropping tools or runtime fields", () => {
  const original = process.stdout.write;
  let output = "";
  const ui = new ConsoleUI(true, () => 40);
  ui.color = false; ui.waiting = () => {};
  process.stdout.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof process.stdout.write;
  try {
    ui.banner("test-model", ["edit-file", "web_search", "load-skill", "run-command"], { cwd: "C:/very-long-workspace/Augment", contextLimit: 500000, compactAt: 400000, sessionLabel: "default" });
    assert.ok(output.includes("edit-file"));
    assert.ok(output.includes("run-command"));
    assert.ok(output.includes("500,000"));
    assert.ok(output.includes("400,000"));
    assert.ok(output.includes("test-model"));
    assert.ok(output.split("\n").every(line => displayWidth(line) < 40));
    output = "";
    ui.begin();
    ui.event({ type: "tool_requested", name: "edit-file" });
    ui.event({ type: "tool_result", name: "edit-file", result: { ok: true, data: { files: [{ path: "app/example.ts", operation: "update" }] } } });
    ui.reply("Updated the requested feature.", { startedAt: "test", elapsedMs: 10, failed: false, calls: [{ mode: "decision", elapsedMs: 10, failed: false, input: 1000, cachedInput: 500, output: 20 }] });
    assert.ok(output.includes("01  edit-file"));
    assert.ok(output.includes("update  app/example.ts"));
    assert.ok(output.includes("1 tool"));
    assert.ok(output.includes("input 1,000"));
    assert.ok(output.includes("output 20"));
    assert.ok(output.split("\n").every(line => displayWidth(line) < 40));
  } finally { process.stdout.write = original; ui.stop(); }
});

test("redirected replies retain plain output and unknown usage is not displayed as zero", () => {
  const original = process.stdout.write;
  let output = "";
  process.stdout.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof process.stdout.write;
  try {
    new ConsoleUI(false).reply("Plain reply.");
    assert.equal(output, "Plain reply.\n");
    output = "";
    const ui = new ConsoleUI(true); ui.color = false;
    ui.reply("Done.", { startedAt: "test", elapsedMs: 10, failed: false, calls: [{ mode: "decision", elapsedMs: 10, failed: false, input: null, cachedInput: null, output: null }] });
    assert.ok(output.includes("input unknown"));
    assert.ok(output.includes("cached unknown"));
  } finally { process.stdout.write = original; }
});

test("status displays complete runtime settings and help lists the local command", () => {
  const original = process.stdout.write;
  let output = "";
  const ui = new ConsoleUI(false);
  ui.color = false;
  process.stdout.write = ((chunk: string | Uint8Array) => { output += chunk.toString(); return true; }) as typeof process.stdout.write;
  try {
    const cwd = "C:/" + "long-directory/".repeat(12);
    ui.status("override-model", ["edit-file", "load-skill"], cwd, CONTEXT_LIMIT, 18000);
    assert.ok(output.includes("Model: override-model"));
    assert.ok(output.includes("Enabled tools: edit-file, load-skill"));
    assert.ok(output.includes(`Working directory: ${cwd}`));
    assert.ok(output.includes("Context guard: 500000 characters (UTF-16 units)"));
    assert.ok(output.includes("Compaction threshold: 18000 characters (UTF-16 units)"));
    output = "";
    ui.status("Codex default", [], cwd, CONTEXT_LIMIT, 400000);
    assert.ok(output.includes("Model: Codex default"));
    assert.ok(output.includes("Enabled tools: none enabled"));
    ui.help();
    assert.ok(output.includes("/status"));
  } finally { process.stdout.write = original; ui.stop(); }
});
