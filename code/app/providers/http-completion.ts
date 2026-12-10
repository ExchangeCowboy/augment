import type { Response } from 'undici';
import { ProviderFailure, transportFailure } from './failure.ts';

// SSE repeats metadata for every delta. Limit the decoded answer separately
// from framing, with independent finite wire/frame/reasoning budgets.
const MAX_CONTENT_BYTES=2_000_000,MAX_WIRE_BYTES=64_000_000;

/** A deliberately conservative recovery guard, not a model/sampling correction.
 * Bound only a contiguous 4KiB periodic answer span (period <=32 characters).
 * Reasoning is not action content and is never inspected by this guard. */
function repetitionGuard(){
  const runs=new Uint32Array(33);let tail='';
  return (chunk:string)=>{
    const window=tail+chunk;
    for(let i=tail.length;i<window.length;i++)for(let period=1;period<=32;period++){
      runs[period]=i>=period&&window[i]===window[i-period]?runs[period]+1:0;
      if(runs[period]>=4096-period)throw new ProviderFailure('repetition');
    }
    tail=window.slice(-32);
  };
}
export async function readCompletion(response:Response,signal?:AbortSignal):Promise<any>{
  if(!response.body)throw new ProviderFailure('invalid-response');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  const streaming=/^text\/event-stream\b/i.test(response.headers.get('content-type')??'');
  const guard=repetitionGuard();
  let buffer='',content='',finish:any=null,usage:any,refusal=false,bytes=0,contentBytes=0,reasoningBytes=0,done=false,complete=false;
  function frame(frame:string){
    if(Buffer.byteLength(frame)>MAX_CONTENT_BYTES)throw new ProviderFailure('response-limit',undefined,'frame');
    const data=frame.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
    if(!data)return;
    if(data==='[DONE]'){done=true;return;}
    if(done)throw new ProviderFailure('invalid-response');
    const value=JSON.parse(data),choice=value.choices?.[0];
    if(value.usage)usage=value.usage;
    if(choice?.index!==undefined&&choice.index!==0)throw new ProviderFailure('invalid-response');
    if(choice?.delta?.refusal)refusal=true;
    for(const key of ['reasoning_content','reasoning'])if(typeof choice?.delta?.[key]==='string')reasoningBytes+=Buffer.byteLength(choice.delta[key]);
    if(reasoningBytes>MAX_CONTENT_BYTES)throw new ProviderFailure('response-limit',undefined,'reasoning');
    if(typeof choice?.delta?.content==='string'){
      contentBytes+=Buffer.byteLength(choice.delta.content);
      if(contentBytes>MAX_CONTENT_BYTES)throw new ProviderFailure('response-limit',undefined,'answer');
      guard(choice.delta.content);
      content+=choice.delta.content;
    }
    if(choice?.finish_reason!=null)finish=choice.finish_reason;
  }
  function consume(){
    let end:number;
    while((end=buffer.indexOf('\n\n'))>=0){const value=buffer.slice(0,end);buffer=buffer.slice(end+2);frame(value);}
  }
  try{
    while(true){
      let part;try{part=await reader.read();}catch(error){throw transportFailure(error,signal);}
      if(part.done)break;
      bytes+=part.value.byteLength;
      if(bytes>(streaming?MAX_WIRE_BYTES:MAX_CONTENT_BYTES))throw new ProviderFailure('response-limit',undefined,streaming?'wire':'body');
      buffer+=decoder.decode(part.value,{stream:true});
      if(streaming){
        buffer=buffer.replace(/\r\n/g,'\n');consume();
        if(Buffer.byteLength(buffer)>MAX_CONTENT_BYTES)throw new ProviderFailure('response-limit',undefined,'frame');
        // DONE terminates the protocol, not the TCP connection. Reject any
        // already-buffered non-whitespace trailer; never wait for later bytes.
        if(done){if(buffer.trim())throw new ProviderFailure('invalid-response');await reader.cancel();break;}
      }
    }
    buffer+=decoder.decode();
    if(!streaming){const value=JSON.parse(buffer);guard(value.choices?.[0]?.message?.content??'');complete=true;return value;}
    buffer=buffer.replace(/\r\n/g,'\n');consume();
    if(buffer.trim()||!done)throw new ProviderFailure('invalid-response');
    complete=true;
    return {choices:[{finish_reason:finish,message:{content,refusal}}],usage};
  }finally{
    // Cancelling the actual HTTP body releases generation, with no action dispatch.
    if(!complete)await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}
