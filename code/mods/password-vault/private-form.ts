import {openSync} from 'node:fs';
import {ReadStream} from 'node:tty';
import {emitKeypressEvents,type Key} from 'node:readline';
import {stdout} from 'node:process';
import {vaultError} from './store.ts';
/** Dedicated controlling-terminal reader, never chat/readline/history. Password is masked. */
export async function privateForm(title:string,target:string,signal?:AbortSignal):Promise<{username:string;password:string}|undefined>{return await terminalForm(title,target,signal) as {username:string;password:string}|undefined;}
export async function confirmSSHReset(details:string,signal?:AbortSignal):Promise<boolean>{return await terminalForm('Reset changed SSH host',details,signal,true)===true;}
async function terminalForm(title:string,target:string,signal?:AbortSignal,reset=false):Promise<{username:string;password:string}|boolean|undefined>{
 if(!stdout.isTTY)throw vaultError();
 const input=new ReadStream(openSync('/dev/tty','r'));const wasRaw=process.stdin.isRaw;
 let pending:((key:Key&{text:string})=>void)|undefined,cancelled=false;const queue:(Key&{text:string})[]=[];
 const cancel=()=>{cancelled=true;pending?.({name:'escape',text:''});pending=undefined;};
 const onKey=(text:string,key:Key)=>{if(key.name==='escape'||key.ctrl&&['c','d'].includes(key.name??'')){cancel();return;}const p=pending;pending=undefined;if(p)p({...key,text});else queue.push({...key,text});};
 const key=async()=>{if(cancelled||signal?.aborted)throw vaultError();return queue.shift()??await new Promise<Key&{text:string}>(r=>pending=r);};
 const ask=async(label:string,masked=false)=>{stdout.write(label);let value='';for(;;){const k=await key();if(cancelled)throw vaultError();if(k.name==='return'){stdout.write('\r\n');return value;}if(k.name==='backspace'){if(value){value=Array.from(value).slice(0,-1).join('');stdout.write('\b \b');}}else if(!k.ctrl&&!k.meta&&k.text&&!/[\x00-\x1f\x7f]/.test(k.text)&&value.length<8192){value+=k.text;stdout.write(masked?'*'.repeat(Array.from(k.text).length):k.text);}}};
 const safe=(s:string)=>s.replace(/[\x00-\x1f\x7f-\x9f]/g,' ');
 try{
  emitKeypressEvents(input);input.setRawMode(true);input.on('keypress',onKey);input.on('end',cancel);input.on('error',cancel);input.resume();
  for(const s of ['SIGINT','SIGTERM','SIGHUP'] as const)process.on(s,cancel);signal?.addEventListener('abort',cancel,{once:true});
  stdout.write('\x1b[?1049h\x1b[r\x1b[?1000l\x1b[?1006l\x1b[2J\x1b[HPassword vault — PRIVATE ENTRY\r\n'+safe(title)+' · '+safe(target)+'\r\nEsc / Ctrl-C cancels. No fields enter chat or model history.\r\n\r\n');
  if(reset)return (await ask('Delete this credential and the old host pin? Type yes: '))==='yes'&&!cancelled&&!signal?.aborted;
  const username=await ask('Username: '),password=await ask('Password: ',true);
  if(!username||!password||cancelled||signal?.aborted)throw vaultError();return {username,password};
 }catch{if(cancelled||signal?.aborted)return undefined;throw vaultError();}
 finally{
  pending=undefined;queue.length=0;input.off('keypress',onKey);input.pause();input.setRawMode(wasRaw??false);input.destroy();
  for(const s of ['SIGINT','SIGTERM','SIGHUP'] as const)process.off(s,cancel);signal?.removeEventListener('abort',cancel);
  stdout.write('\x1b[2J\x1b[H\x1b[?1049l\x1b[0m\x1b[?25h');
 }
}
