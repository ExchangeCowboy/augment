import type {Writable} from 'node:stream';
import {StringDecoder} from 'node:string_decoder';
/** Runtime-only values. Never put this type in tool arguments, events or results. */
export type PrivateProcessInput={value:string;prompt?:{stream:'stdout'|'stderr';text:string}};
export function redactPrivate(value:string,secrets:readonly string[]):string{
 for(const secret of secrets)for(const encoded of new Set([secret,Buffer.from(secret).toString('base64'),Buffer.from(secret).toString('hex'),encodeURIComponent(secret)]))if(encoded)value=value.split(encoded).join('[redacted]');
 return value;
}
/** This controller belongs to exactly one invocation/channel. No global sessions or replay. */
export function privateInput(stdin:Writable,steps:readonly PrivateProcessInput[],valid:()=>boolean=()=>true){
 let index=0,stopped=false,seen={stdout:'',stderr:''};
 const decoders={stdout:new StringDecoder('utf8'),stderr:new StringDecoder('utf8')};
 const stop=()=>{stopped=true;seen={stdout:'',stderr:''};};
 const send=()=>{
  if(stopped||!valid()){stop();return;}
  const step=steps[index++];stdin.write(step.value+'\n');seen={stdout:'',stderr:''};
  if(index===steps.length){stdin.end();stop();}
 };
 stdin.on('error',stop);
 if(!steps.length){stdin.end();stop();}else if(!steps[0].prompt)send();
 return {stop,get submitted(){return index;},observe(stream:'stdout'|'stderr',chunk:Buffer|string){
  if(stopped)return;if(!valid()){stop();return;}
  const prompt=steps[index]?.prompt;if(!prompt||prompt.stream!==stream)return;
  const next=seen[stream]+(typeof chunk==='string'?chunk:decoders[stream].write(chunk));
  if(next.includes(prompt.text))send();else seen[stream]=next.slice(-8192);
 }};
}
