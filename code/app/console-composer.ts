import { StringDecoder } from 'node:string_decoder';

export const composerModes = '\x1b[?1000l\x1b[?1006l\x1b[?2004h\x1b[>1u\x1b[>4;2m';
export const composerReset = '\x1b[?2004l\x1b[<u\x1b[>4;0m';
const segments = new Intl.Segmenter(undefined,{granularity:'grapheme'});
const safe = (s:string) => s.replace(/\r\n?/g,'\n').replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,'');
/** One draft, independent of the inference loop. Paste is data, never keypresses. */
export class ConsoleComposer {
  text=''; cursor=0; private pending=''; private paste=false; private literal=false;
  private decoder=new StringDecoder('utf8'); private timer?:ReturnType<typeof setTimeout>;
  private callbacks:{change:(text:string,cursor:number)=>void;submit:(text:string)=>void;cancel:()=>void;exit:()=>void;navigate:(action:'up'|'down'|'latest')=>void;notice:(text:string)=>void};
  constructor(callbacks:ConsoleComposer['callbacks']){this.callbacks=callbacks;}
  private insert(s:string){this.text=this.text.slice(0,this.cursor)+s+this.text.slice(this.cursor);this.cursor+=s.length;}
  private boundary(direction:-1|1){const indices=[...segments.segment(this.text)].map(p=>p.index);return direction<0?(indices.findLast(i=>i<this.cursor)??0):(indices.find(i=>i>this.cursor)??this.text.length);}
  private wordBoundary(direction:-1|1){
    const parts=[...segments.segment(this.text)];let cursor=this.cursor;
    if(direction<0)parts.reverse();
    // Skip adjacent whitespace, then the word. All positions are grapheme boundaries.
    for(const whitespace of [true,false])for(const part of parts){
      if(direction<0?part.index>=cursor:part.index<cursor)continue;
      if(/\s/u.test(part.segment)!==whitespace)break;
      cursor=part.index+(direction>0?part.segment.length:0);
    }
    return cursor;
  }
  feed(chunk:Buffer|string){this.pending+=typeof chunk==='string'?chunk:this.decoder.write(chunk);this.drain();}
  private drain(){
    clearTimeout(this.timer);
    while(this.pending){
      if(this.paste||this.literal){
        const markers=this.literal?['\x16','\x1b[118;5u','\x1b[27;5;118~']:['\x1b[201~'];
        const match=markers.map(marker=>({marker,end:this.pending.indexOf(marker)})).filter(v=>v.end>=0).sort((a,b)=>a.end-b.end)[0];
        const marker=match?.marker??markers[0],end=match?.end??-1;
        const abortMatch=['\x03','\x1b[99;5u','\x1b[27;5;99~'].map(marker=>({marker,end:this.pending.indexOf(marker)})).filter(v=>v.end>=0).sort((a,b)=>a.end-b.end)[0];
        const abort=abortMatch?.end??-1;
        if(abort>=0&&(end<0||abort<end)){this.insert(safe(this.pending.slice(0,abort)));this.pending=this.pending.slice(abort+abortMatch!.marker.length);this.paste=this.literal=false;this.callbacks.notice('Paste ended without sending. Review the draft.');continue;}
        if(end>=0){this.insert(safe(this.pending.slice(0,end)));this.pending=this.pending.slice(end+marker.length);this.paste=this.literal=false;continue;}
        let keep=0;for(const prefix of [...markers,'\x1b[99;5u','\x1b[27;5;99~'])for(let n=1;n<prefix.length;n++)if(this.pending.endsWith(prefix.slice(0,n)))keep=Math.max(keep,n);
        const take=this.pending.length-keep;
        // Keep CR at a chunk boundary so CRLF becomes exactly one newline.
        const amount=take&&this.pending[take-1]==='\r'?take-1:take;
        if(amount){this.insert(safe(this.pending.slice(0,amount)));this.pending=this.pending.slice(amount);}
        break;
      }
      if(this.pending.startsWith('\x1b[200~')){this.paste=true;this.pending=this.pending.slice(6);continue;}
      const c=this.pending[0];
      if(c==='\x1b'){
        const seq=/^\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|[bf])/.exec(this.pending)?.[0];
        if(!seq){
          if(this.pending==='\x1b'||/^\x1b(?:\[[0-?]*[ -/]*)?$/.test(this.pending)){
            this.timer=setTimeout(()=>{if(this.pending==='\x1b'){this.pending='';this.callbacks.cancel();}else{this.pending='';this.callbacks.notice('Incomplete terminal key ignored.');}},80);this.timer.unref();break;
          }
          this.pending=this.pending.slice(1);continue;
        }
        this.pending=this.pending.slice(seq.length);
        if(['\x1b[99;5u','\x1b[100;5u','\x1b[27;5;99~','\x1b[27;5;100~'].includes(seq)){this.callbacks.exit();continue;}
        if(['\x1b[118;5u','\x1b[27;5;118~'].includes(seq)){this.literal=true;this.callbacks.notice('Literal paste: paste now, then Ctrl+V to finish without sending.');continue;}
        if(['\x1b[13;2u','\x1b[10;2u','\x1b[27;2;13~','\x1b[13;2~'].includes(seq))this.insert('\n');
        else if(seq==='\x1b[13u'||seq==='\x1b[13;1u')this.send();
        else if(seq==='\x1b[27u')this.callbacks.cancel();
        else if(['\x1bb','\x1b[1;5D','\x1b[5D'].includes(seq))this.cursor=this.wordBoundary(-1);
        else if(['\x1bf','\x1b[1;5C','\x1b[5C'].includes(seq))this.cursor=this.wordBoundary(1);
        else if(seq==='\x1b[D')this.cursor=this.boundary(-1);
        else if(seq==='\x1b[C')this.cursor=this.boundary(1);
        else if(['\x1b[H','\x1bOH'].includes(seq))this.cursor=this.text.lastIndexOf('\n',this.cursor-1)+1;
        else if(['\x1b[F','\x1bOF'].includes(seq)){const end=this.text.indexOf('\n',this.cursor);this.cursor=end<0?this.text.length:end;}
        else if(seq==='\x1b[3~'){const end=this.boundary(1);this.text=this.text.slice(0,this.cursor)+this.text.slice(end);}
        else if(seq==='\x1b[5~')this.callbacks.navigate('up');
        else if(seq==='\x1b[6~')this.callbacks.navigate('down');
        else if(['\x1b[1;5F','\x1b[4;5~'].includes(seq))this.callbacks.navigate('latest');
        else if(seq==='\x1b[A'||seq==='\x1b[B'){
          const start=this.text.lastIndexOf('\n',this.cursor-1)+1,col=this.cursor-start;
          if(seq==='\x1b[A'&&start){const prev=this.text.lastIndexOf('\n',start-2)+1;this.cursor=Math.min(start-1,prev+col);}
          if(seq==='\x1b[B'){const next=this.text.indexOf('\n',this.cursor);if(next>=0){const end=this.text.indexOf('\n',next+1);this.cursor=Math.min(end<0?this.text.length:end,next+1+col);}}
        }
        continue;
      }
      const cp=String.fromCodePoint(this.pending.codePointAt(0)!);this.pending=this.pending.slice(cp.length);
      if(c==='\r'||c==='\n'){this.send();if(c==='\r'&&this.pending[0]==='\n')this.pending=this.pending.slice(1);}
      else if(c==='\x16'){this.literal=true;this.callbacks.notice('Literal paste: paste now, then Ctrl+V to finish without sending.');}
      else if(c==='\x03'||c==='\x04')this.callbacks.exit();
      else if(c==='\x7f'||c==='\b'){const prev=this.boundary(-1);this.text=this.text.slice(0,prev)+this.text.slice(this.cursor);this.cursor=prev;}
      else if(c==='\x01')this.cursor=0;
      else if(c==='\x05')this.cursor=this.text.length;
      else if(c==='\x15'){this.text=this.text.slice(this.cursor);this.cursor=0;}
      else if(c==='\t')this.insert('  ');
      else if(cp>=' '&&c!=='\x7f')this.insert(cp);
    }
    this.callbacks.change(this.text,this.cursor);
  }
  private send(){const text=this.text;this.text='';this.cursor=0;if(text.trim())this.callbacks.submit(text);}
  close(){clearTimeout(this.timer);this.pending='';}
}
