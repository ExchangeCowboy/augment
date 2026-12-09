const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function cells(grapheme: string): number {
  if (/^[\p{Mark}\u200d\ufe0f]+$/u.test(grapheme)) return 0;
  if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(grapheme)) return 2;
  const point = grapheme.codePointAt(0)!;
  return point >= 0x1100 && (point <= 0x115f || point === 0x2329 || point === 0x232a ||
    (point >= 0x2e80 && point <= 0xa4cf) || (point >= 0xac00 && point <= 0xd7a3) ||
    (point >= 0xf900 && point <= 0xfaff) || (point >= 0xfe10 && point <= 0xfe6f) ||
    (point >= 0xff01 && point <= 0xff60) || (point >= 0xffe0 && point <= 0xffe6) ||
    (point >= 0x20000 && point <= 0x3fffd)) ? 2 : 1;
}

export function displayWidth(text: string): number {
  return [...segments.segment(text)].reduce((sum, part) => sum + cells(part.segment), 0);
}

function prefix(text: string, width: number): string {
  let result = "", used = 0;
  for (const part of segments.segment(text)) {
    const size = cells(part.segment);
    if (used + size > width) break;
    result += part.segment; used += size;
  }
  return result;
}

export function fitLine(text: string, width: number): string {
  width = Math.max(0, Math.floor(width));
  if (displayWidth(text) <= width) return text;
  return width ? prefix(text, width - 1) + "…" : "";
}

export function wrapLines(text: string, width: number): string[] {
  width = Math.max(2, Math.floor(width));
  const result: string[] = [];
  for (const original of text.split("\n")) {
    let line = original;
    while (displayWidth(line) > width) {
      const part = prefix(line, width);
      const space = part.lastIndexOf(" ");
      const cut = space > 0 ? space : part.length;
      result.push(line.slice(0, cut));
      line = line.slice(cut).replace(/^ +/, "");
    }
    result.push(line);
  }
  return result;
}

/** Wrap visible cells while retaining only SGR (style), not terminal controls.
 * Each row is independently paintable: replay its active styles, then reset.
 */
export function wrapStyledLines(text:string,width:number):string[]{
  const result:string[]=[];
  let active='';
  for(const original of text.split('\n')){
    const events:{at:number;code:string}[]=[];
    let plain='',last=0;
    for(const match of original.matchAll(/\x1b\[[0-?]*[ -/]*[@-~]/g)){
      plain+=original.slice(last,match.index);
      if(/^\x1b\[[0-9;:]*m$/.test(match[0]))events.push({at:plain.length,code:match[0]});
      last=match.index+match[0].length;
    }
    plain+=original.slice(last);
    let position=0,event=0;
    const apply=(code:string)=>{if(/^\x1b\[(?:0)?m$/.test(code))active='';else active+=code;};
    const rows=wrapLines(plain,width);
    for(let i=0;i<rows.length;i++){
      const row=rows[i],end=position+row.length;
      while(event<events.length&&events[event].at<=position)apply(events[event++].code);
      let styled=active,cursor=position;
      while(event<events.length&&events[event].at<end){
        const next=events[event++];styled+=plain.slice(cursor,next.at)+next.code;cursor=next.at;apply(next.code);
      }
      styled+=plain.slice(cursor,end);
      result.push(styled+(events.length||active?'\x1b[0m':''));
      position=end;
      if(i<rows.length-1)while(plain[position]===' ')position++;
    }
    while(event<events.length)apply(events[event++].code);
  }
  return result;
}

/** Reserve the terminal's last cell to avoid automatic wrapping on redraw. */
export function activityLine(label: string, elapsed: string, frame: string, columns: number): string {
  const available = Math.max(0, columns - 1);
  const leading = `  ${frame} `, trailing = ` · ${elapsed}s`;
  if (displayWidth(leading + trailing) >= available) return fitLine(`${frame} ${elapsed}s`, available);
  return leading + fitLine(label, available - displayWidth(leading + trailing)) + trailing;
}

export function activityBlock(label: string, elapsed: string, tick: number, tools: number, columns: number): string[] {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const spinner = frames[tick % frames.length];
  if (columns < 42) return [activityLine(label, elapsed, spinner, columns)];
  const phase = label.startsWith("Running") ? "EXECUTING" : label.startsWith("Compacting") ? "COMPACTING" : "THINKING";
  const rail = Array.from({ length: 8 }, (_, i) => i === tick % 8 || i === (tick + 1) % 8 ? "━" : "·").join("");
  return [
    activityLine(`${phase}  ${rail}  ${tools} tool${tools === 1 ? "" : "s"}`, elapsed, spinner, columns),
    fitLine(`    └─ ${label}`, columns - 1),
  ];
}
