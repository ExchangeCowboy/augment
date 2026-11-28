import {providerURL} from './provider-url.ts';

/** Optional metadata query only; bounded even for streaming/chunked responses. */
export async function discoverModels(base:string,keyName?:string,timeout=4000, secret?:string):Promise<string[]> {
 const url=providerURL(base);url.pathname=url.pathname.replace(/\/$/,'')+'/models';
 if(keyName&&!/^[A-Za-z_][A-Za-z0-9_]*$/.test(keyName))throw new Error('Enter an environment variable name, not a key.');
 try {
  const key=secret ?? (keyName?process.env[keyName]:undefined);
  const response=await fetch(url,{headers:key?{Authorization:`Bearer ${key}`}:{},signal:AbortSignal.timeout(timeout),redirect:'error'});
  if(!response.ok||!response.body){await response.body?.cancel();return [];}
  const reader=response.body.getReader();let bytes=0;const chunks:Uint8Array[]=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>262144)return [];chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!Array.isArray(data.data)||data.data.length>256)return [];
  const ids=data.data.map((item:unknown)=>typeof item==='object'&&item!==null&&'id' in item?(item as {id:unknown}).id:undefined);
  if(ids.some((id:unknown)=>typeof id!=='string'||!id.trim()||id.length>512||/[\x00-\x1f\x7f]/.test(id)))return [];
  return [...new Set(ids)] as string[];
 }catch{return [];}
}
