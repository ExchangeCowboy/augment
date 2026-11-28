import { displayWidth, fitLine, wrapLines } from "./terminal-layout.ts";
import type { RunUsage } from "./usage.ts";
import { accentCodes } from "./terminal-theme.ts";

const at = (row: number, column = 1) => `\x1b[${row};${column}H`;
const erase = "\x1b[2K";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function count(value: number): string {
  return value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}m` : value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
}

export function sessionStatus(model: string, runs: RunUsage[], width: number): string {
  const calls = runs.flatMap(run => run.calls);
  const total = (key: "input" | "cachedInput" | "output") => {
    if (calls.some(call => call[key] === null)) return "?";
    const value = calls.reduce((sum, call) => sum + call[key]!, 0);
    return Number.isSafeInteger(value) ? count(value) : "?";
  };
  const short = model;
  const detailed = ` ${short}  │  IN ${total("input")}  │  CACHE ${total("cachedInput")}  │  OUT ${total("output")}`;
  const compact = ` ${fitLine(short, 10)} I:${total("input")} C:${total("cachedInput")} O:${total("output")}`;
  return fitLine(displayWidth(detailed) <= width ? detailed : compact, width);
}

export function inputViewport(text: string, cursor: number, width: number): { lines: string[]; cursor: number; cursorRow: number } {
  width = Math.max(2, width);
  cursor = Math.max(0, Math.min(cursor, text.length));
  const lines = [""];
  let row = 0, column = 0, cursorRow = 0, cursorColumn = 0;
  for (const part of graphemes.segment(text)) {
    if(part.segment==='\n'||part.segment==='\r\n'){if(part.index===cursor){cursorRow=row;cursorColumn=column;}lines.push('');row++;column=0;continue;}
    const cells = displayWidth(part.segment);
    if (column + cells > width) { lines.push(""); row++; column = 0; }
    if (part.index <= cursor) { cursorRow = row; cursorColumn = column; }
    lines[row] += part.segment;
    column += cells;
    if (column === width) { lines.push(""); row++; column = 0; }
  }
  if (cursor === text.length) { cursorRow = row; cursorColumn = column; }
  const start = Math.max(0, cursorRow - 2);
  return { lines: lines.slice(start, start + 3), cursor: cursorColumn, cursorRow: cursorRow - start };
}

/** Retained history viewport, plus reserved activity/status/input rows. */
export class ConsoleDock {
  name="AUGMENT";
  active = true;
  busy = false;
  history: string[] = [];
  preview: string[] = [];
  offset = 0;
  private lastLayout: { text: string; source: number; part: number }[] = [];
  private lastEnd = 0;
  private partial = false;
  private layoutColumns = 0;
  private wrapped: { line: string; rows: string[] }[] = [];
  private archivedThrough=0;
  input = "";
  cursor = 0;
  activity: string[] = [];
  rendered = new Map<number, string>();
  write: (text: string) => void;
  size: () => { columns: number; rows: number };
  status: (width: number) => string;
  color: () => boolean;
  accent: ReturnType<typeof accentCodes>;
  constructor(write: (text: string) => void, size: () => { columns: number; rows: number },
    status: (width: number) => string, color: () => boolean, accent = accentCodes()) {
    this.accent = accent;
    this.write = write; this.size = size; this.status = status; this.color = color;
    // Native mouse ownership: normal drag/copy and wheel are the host's.
    // PgUp/PgDn navigate retained history independently of host scrollback.
    this.write("\x1b[?1000l\x1b[?1006l\x1b[r\x1b[2J\x1b[H");
    this.resize();
  }
  private dimensions() {
    const { columns, rows } = this.size();
    const activity = rows >= 8 ? 2 : 0;
    return { columns: Math.max(18, columns), rows: Math.max(5, rows), activity, end: Math.max(1, rows - 4 - activity) };
  }
  print(text: string): void {
    if (!this.active) { this.write(text); return; }
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    if (this.partial) lines[0] = this.history.pop()! + lines[0];
    this.partial = !text.endsWith("\n");
    this.history.push(...(this.partial ? lines : lines.slice(0, -1)));
    this.redrawHistory();
  }
  showPreview(text: string): void {
    this.preview = text ? [`  ♗ ${this.name} · composing`, ...text.split("\n").map(line => "  " + line)] : [];
    this.redrawHistory();
  }
  private restoreCursor(): void {
    const { rows, columns } = this.dimensions();
    const visible = inputViewport(this.input, this.cursor, Math.max(2, columns - 9));
    this.write(at(rows - 2 + visible.cursorRow, 9 + visible.cursor));
  }
  footer(): void {
    if (!this.active || this.tooSmall()) return;
    const { rows, columns } = this.dimensions();
    const hint = this.offset ? ` ↑${this.offset} · Ctrl+End latest` : " · PgUp history · Esc stop";
    const status = fitLine(this.status(Math.max(1, columns - 1 - displayWidth(hint))) + hint, columns - 1);
    const padded = status + " ".repeat(Math.max(0, columns - 1 - displayWidth(status)));
    this.write(at(rows - 3) + erase + (this.color() ? `\x1b[${this.accent.background}m${padded}\x1b[0m` : padded));
    const view = inputViewport(this.input, this.cursor, Math.max(2, columns - 9));
    const prompt = "  YOU › ";
    for (let i = 0; i < 3; i++) {
      const line = (i === 0 ? prompt : "        ") + (view.lines[i] ?? "");
      this.write(at(rows - 2 + i) + erase + (this.color() ? `\x1b[${this.accent.foreground}m${line}\x1b[0m` : line));
    }
    this.restoreCursor();
  }
  setInput(text: string, cursor: number): void {
    this.input = text.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, " "); this.cursor = cursor;
    this.footer();
  }
  setBusy(busy: boolean): void { this.busy = busy; this.footer(); }
  showActivity(lines: string[]): void {
    if (!this.active) return;
    this.activity = lines;
    if (this.tooSmall()) return;
    const { end, activity } = this.dimensions();
    for (let i = 0; i < activity; i++) this.write(at(end + 1 + i) + erase + (lines[i] ?? ""));
    this.footer();
  }
  private tooSmall(): boolean { const { rows, columns } = this.size(); return rows < 5 || columns < 18; }
  private redrawHistory(preserveAnchor = true): void {
    if (this.tooSmall()) return;
    const { end } = this.dimensions();
    const layout = this.historyLayout();
    if (this.offset && preserveAnchor && this.lastLayout.length) {
      const top = Math.max(0, this.lastLayout.length - this.offset - this.lastEnd);
      const anchor = this.lastLayout[top];
      let start = layout.findIndex(line => line.source === anchor.source && line.part >= anchor.part);
      if (start < 0) start = layout.findIndex(line => line.source >= anchor.source);
      this.offset = Math.max(0, layout.length - end - (start < 0 ? layout.length : start));
    }
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, layout.length - end)));
    // Commit retired logical output to the host's normal scrollback too. A dock
    // repaint alone never scrolls a terminal, leaving its native wheel empty.
    // Do not move screen rows while the owner is reading a retained page.
    if(!this.offset){
      const through=Math.min(this.history.length-(this.partial?1:0),layout[Math.max(0,layout.length-end)]?.source??0);
      if(through>this.archivedThrough){
        const {rows,columns}=this.dimensions();
        for(const line of this.history.slice(this.archivedThrough,through)){
          const plain=line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
          for(const row of wrapLines(plain,Math.max(1,columns-1)))this.write(at(1)+erase+row+at(rows)+'\n');
        }
        this.archivedThrough=through;this.rendered.clear();
      }
    }
    this.lastLayout = layout; this.lastEnd = end;
    const renderedHistory = layout.map(line => line.text);
    const until = Math.max(0, renderedHistory.length - this.offset);
    const lines = renderedHistory.slice(Math.max(0, until - end), until);
    for (let row = 1; row <= end; row++) {
      const text = lines[row - 1] ?? "";
      if (this.rendered.get(row) !== text) {
        this.write(at(row) + erase + text); this.rendered.set(row, text);
      }
    }
    this.showActivity(this.activity);
  }
  private historyLayout(): { text: string; source: number; part: number }[] {
    const { columns } = this.dimensions();
    if (this.layoutColumns !== columns) { this.wrapped = []; this.layoutColumns = columns; }
    const logical = [...this.history, ...this.preview];
    this.wrapped.length = logical.length;
    return logical.flatMap((line, source) => {
      if (this.wrapped[source]?.line !== line) {
        const plain = line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
        this.wrapped[source] = { line, rows: displayWidth(plain) < columns ? [line] : wrapLines(plain, columns - 1) };
      }
      return this.wrapped[source].rows.map((text, part) => ({ text, source, part }));
    });
  }
  page(direction: -1 | 1): void {
    if (!this.active) return;
    const { end } = this.dimensions();
    this.scroll(direction * end);
  }
  scroll(lines: number): void {
    if (!this.active) return;
    const { end } = this.dimensions();
    this.offset = Math.max(0, Math.min(Math.max(0, this.historyLayout().length - end), this.offset + lines));
    this.redrawHistory(false);
  }
  resize(): void {
    if (!this.active) return;
    const { rows, columns } = this.size();
    if (rows < 5 || columns < 18) { this.write("\x1b[2J\x1b[HResize to continue"); return; }
    this.rendered.clear();
    this.write("\x1b[2J");
    this.redrawHistory();
  }
  close(): void {
    if (!this.active) return;
    const { rows, end } = this.dimensions();
    for (let row = end + 1; row <= rows; row++) this.write(at(row) + erase);
    this.write("\x1b[?1000l\x1b[?1006l\x1b[r" + at(rows));
    this.active = false;
  }
}
