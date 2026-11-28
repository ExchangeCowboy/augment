import { emitKeypressEvents, type Key } from 'node:readline';
import { stdin, stdout } from 'node:process';

export const BLUE = '\x1b[38;2;22;156;172m';
export class ConfigCancelled extends Error { constructor() { super('Configuration cancelled. Run augment config to retry.'); } }
/** One raw-mode owner; every exit restores the original terminal mode. No readline echo of secrets. */
export class ConfigTerminal {
  private previous = stdin.isRaw;
  private pending?: {resolve:(key:Key & {text:string})=>void;reject:(error:Error)=>void};
  private cancelled = false;
  private queue:(Key & {text:string})[]=[];
  check() { if(this.cancelled) throw new ConfigCancelled(); }
  private onKey = (text:string, key:Key) => {
    if ((key.ctrl && ['c','d'].includes(key.name ?? '')) || key.name === 'escape') { this.cancel(); return; }
    const pending=this.pending; this.pending=undefined;
    if(pending)pending.resolve({...key,text});else this.queue.push({...key,text});
  };
  private onSignal = () => this.cancel();
  constructor() {
    if (!stdin.isTTY || !stdout.isTTY) throw new Error('augment config requires an interactive terminal.');
    emitKeypressEvents(stdin); stdin.setRawMode(true); stdin.resume(); stdin.on('keypress',this.onKey); stdin.on('end',this.onSignal); stdin.on('close',this.onSignal); stdin.on('error',this.onSignal);
    for(const signal of ['SIGINT','SIGTERM','SIGHUP'] as const) process.on(signal,this.onSignal);
  }
  private cancel() { this.cancelled=true;this.pending?.reject(new ConfigCancelled());this.pending=undefined; }
  private key():Promise<Key & {text:string}> {
    if(this.cancelled) return Promise.reject(new ConfigCancelled());
    if(this.queue.length)return Promise.resolve(this.queue.shift()!);
    return new Promise((resolve,reject)=>{this.pending={resolve,reject};});
  }
  print(text:string) { stdout.write(text+'\n'); }
  async checklist(rows:{id:string;label:string;description:string;enabled:boolean;error:string|null}[]):Promise<Record<string,boolean>> {
    let focus=0;const selected=Object.fromEntries(rows.filter(row=>!row.error).map(row=>[row.id,row.enabled]));
    // Metadata is untrusted terminal text: strip controls, including escape sequences.
    const plain=(value:string)=>value.replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
    const draw=()=>{
      stdout.write('\x1b[H\x1b[2J\x1b[3J'+BLUE+'Augment Mods\x1b[0m\n\n');
      if(!rows.length)this.print('No installed mods found in mods/.');
      const height=Math.max(1,(stdout.rows??24)-8),start=Math.max(0,Math.min(focus-Math.floor(height/2),rows.length-height));
      rows.slice(start,start+height).forEach((row,offset)=>{
        const i=start+offset,text=`${focus===i?'>':' '} ( ${selected[row.id]?'•':' '} ) ${plain(row.label)} — ${plain(row.description)}${row.error?' [Unavailable: '+plain(row.error)+']':''}`;
        const width=Math.max(10,(stdout.columns??80)-1),characters=Array.from(text);
        this.print(characters.length>width?characters.slice(0,width-1).join('')+'…':text);
      });
      if(rows.length>height)this.print(`Showing ${start+1}–${Math.min(rows.length,start+height)} of ${rows.length} mods.`);
      this.print('\n'+BLUE+'Up/Down move · Space toggles · Enter saves · Esc/Ctrl-C cancels.\nRestart Augment to apply changes.\x1b[0m');
    };
    draw();for(;;){const key=await this.key();
      if(key.name==='up'&&rows.length)focus=(focus+rows.length-1)%rows.length;
      else if(key.name==='down'&&rows.length)focus=(focus+1)%rows.length;
      else if(key.name==='space'&&rows[focus]&&!rows[focus].error)selected[rows[focus].id]=!selected[rows[focus].id];
      else if(key.name==='return'){this.check();return selected;}
      draw();
    }
  }
  async select():Promise<'codex'|'openai-compatible'> {
    return await this.radio('Our first step is to configure the Augment to use an LLM.',[
      {id:'codex',label:'OpenAI Subscription'}, {id:'openai-compatible',label:'Custom API (Local LLM)'}
    ]) as 'codex'|'openai-compatible';
  }
  async radio(title:string,rows:{id:string;label:string}[]):Promise<string> {
    if(!rows.length)throw new Error('No choices available.');
    let focus=0, selected=-1;
    const plain=(value:string)=>value.replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
    const draw=()=>{
      stdout.write('\x1b[H\x1b[2J\x1b[3J'+BLUE+plain(title)+'\x1b[0m\n\n');
      const height=Math.max(1,(stdout.rows??24)-7),start=Math.max(0,Math.min(focus-Math.floor(height/2),rows.length-height));
      rows.slice(start,start+height).forEach((row,offset)=>{const i=start+offset;this.print(`${focus===i?'>':' '} ( ${selected===i?'•':' '} ) ${plain(row.label)}`);});
      this.print('\n'+BLUE+'Up/Down move · Space selects · Enter confirms · Esc/Ctrl-C cancels.\x1b[0m');
    };
    draw();
    for(;;) {
      const key=await this.key();
      if(key.name==='up')focus=(focus+rows.length-1)%rows.length;
      else if(key.name==='down')focus=(focus+1)%rows.length;
      else if(key.name==='space')selected=focus;
      else if(key.name==='return'&&selected>=0) {stdout.write('\x1b[H\x1b[2J');return rows[selected].id;}
      draw();
    }
  }
  ports() {
    const lines=['┌─ Common server ports ─┐','│ Ollama          11434 │','│ llama.cpp        9931 │','│ Strata           8080 │','│ LM Studio        1234 │','└──────────────────────┘'];
    if((stdout.columns??80)>=140) {
      const column=(stdout.columns??120)-25;
      stdout.write('\x1b[H\x1b[2J\x1b[s');
      lines.forEach((line,i)=>stdout.write(`\x1b[${i+1};${column}H${BLUE}${line}\x1b[0m`));
      stdout.write('\x1b[u');
    } else this.print(BLUE+lines.join('\n')+'\x1b[0m\n');
  }
  async ask(prompt:string, masked=false):Promise<string> {
    stdout.write(prompt);let value='';
    for(;;) {
      const key=await this.key();
      if(key.name==='return'){stdout.write('\n');return value;}
      if(key.name==='backspace') {if(value){value=Array.from(value).slice(0,-1).join('');stdout.write('\b \b');}}
      else if(!key.ctrl&&!key.meta&&key.text&&!/[\x00-\x1f\x7f]/.test(key.text)&&value.length<8192) {value+=key.text;stdout.write(masked?'*'.repeat(Array.from(key.text).length):key.text);}
    }
  }
  async external<T>(action:()=>Promise<T>):Promise<T> {
    stdin.off('keypress',this.onKey);stdin.setRawMode(false);stdin.pause();
    try {return await action();} finally {stdin.setRawMode(true);stdin.resume();stdin.on('keypress',this.onKey);}
  }
  close() {
    stdin.off('keypress',this.onKey);stdin.off('end',this.onSignal);stdin.off('close',this.onSignal);stdin.off('error',this.onSignal);stdin.setRawMode(this.previous??false);stdin.pause();
    for(const signal of ['SIGINT','SIGTERM','SIGHUP'] as const)process.off(signal,this.onSignal);
    stdout.write('\x1b[0m\x1b[?25h\n');
  }
}
