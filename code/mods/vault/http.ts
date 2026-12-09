import {Vault} from './store.ts';
import {httpTarget as target,httpFetch,httpError,httpFailure,httpStatus} from './http-transport.ts';
function method(value:string){if(!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(value))throw httpError('invalid_request');return value;}
async function json(response:Response){const reader=response.body?.getReader();if(!reader)throw httpError('invalid_response');let size=0;const chunks:Uint8Array[]=[];try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.length;if(size>262144)throw httpError('invalid_response');chunks.push(r.value);}try{return JSON.parse(Buffer.concat(chunks).toString());}catch{throw httpError('invalid_response');}}finally{await reader.cancel();}}
/** Status-only stateless consumers remain available. */
export async function httpUse(vault:Vault,id:string,mode:'basic'|'form',verb:string='GET',body?:string){
 try{return await vault.use(id,async c=>{
  const url=target(c.target),headers:Record<string,string>={};method(verb);let payload=body;
  if(mode==='basic'){headers.authorization='Basic '+Buffer.from(c.username+':'+c.password).toString('base64');if(c.username.includes(':'))throw httpError('invalid_request');}
  else if(mode==='form'){if(verb!=='POST'||body!==undefined)throw httpError('invalid_request');headers['content-type']='application/x-www-form-urlencoded';payload=new URLSearchParams({username:c.username,password:c.password}).toString();}
  else throw httpError('invalid_request');
  const response=await httpFetch(url,{method:verb,headers,body:payload});
  const status=response.status;await response.body?.cancel();return {status,diagnostic:httpStatus(status),authenticated_request_sent:true,response_content:'withheld (may contain secrets)',redirect_followed:false};
 });}catch(error){httpFailure(error);}
}
/** Proxmox ticket exchange; only the runtime sees ticket/CSRF. Saved target is the full ticket URL. */
export async function httpLogin(vault:Vault,id:string){
 try{vault.clearSession(id);const revision=vault.revision(id);return await vault.use(id,async c=>{
  const url=target(c.target);if(url.pathname!=='/api2/json/access/ticket'||url.search)throw httpError('invalid_request');
  const response=await httpFetch(url,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:c.username,password:c.password}).toString()});
  if(response.status!==200){await response.body?.cancel();return {status:response.status,diagnostic:httpStatus(response.status),session_ready:false};}
  const data=(await json(response))?.data;
  if(!data||typeof data.ticket!=='string'||!data.ticket.length||data.ticket.length>16384||/[\x00-\x20;\x7f]/.test(data.ticket)||typeof data.CSRFPreventionToken!=='string'||!data.CSRFPreventionToken.length||data.CSRFPreventionToken.length>16384||/[\x00-\x20\x7f]/.test(data.CSRFPreventionToken))throw httpError('invalid_response');
  vault.saveSession(id,revision,{origin:url.origin,ticket:data.ticket,csrf:data.CSRFPreventionToken,expires:Date.now()+90*60*1000});return {status:200,session_ready:true};
 });}catch(error){httpFailure(error);}
}
/** Explicit scalar JSON pointers only; no raw response/header/token export. */
export async function httpRequest(vault:Vault,id:string,path:string,verb='GET',body?:string,fields:string[]=[]){
 try{return await vault.use(id,async c=>{
  const s=vault.session(id),base=target(c.target);if(!s||s.origin!==base.origin)throw httpError('session_required');
  if(!path.startsWith('/api2/json/')||/[\\\x00-\x20\x7f]/.test(path)||path.includes('#'))throw httpError('invalid_request');
  const url=new URL(path,base);if(url.origin!==s.origin||!url.pathname.startsWith('/api2/json/')||url.pathname==='/api2/json/access/ticket')throw httpError('invalid_request');method(verb);
  if(!Array.isArray(fields)||fields.length>20||fields.some(p=>typeof p!=='string'||p.length>256||!/^\/(?:[^~]|~[01])*$/.test(p)||/(password|secret|token|ticket|cookie|authorization|csrf)/i.test(p)))throw httpError('invalid_request');
  const headers:Record<string,string>={cookie:'PVEAuthCookie='+s.ticket};if(!['GET','HEAD'].includes(verb))headers.CSRFPreventionToken=s.csrf;if(body!==undefined)headers['content-type']='application/x-www-form-urlencoded';
  const response=await httpFetch(url,{method:verb,headers,body});
  if([401,403].includes(response.status))vault.clearSession(id);
  const result:any={status:response.status,diagnostic:httpStatus(response.status),authenticated_request_sent:true,redirect_followed:false};
  if(fields.length&&response.status>=200&&response.status<300){const data=await json(response);const selected:Record<string,unknown>={};const secrets=[c.password,s.ticket,s.csrf].flatMap(v=>[v,Buffer.from(v).toString('base64'),encodeURIComponent(v)]);
   for(const pointer of fields){let value=data;for(const part of pointer.slice(1).split('/').map(p=>p.replace(/~1/g,'/').replace(/~0/g,'~'))){if(!value||typeof value!=='object'||!Object.hasOwn(value,part))throw httpError('invalid_request');value=value[part];}
    if(value!==null&&!['string','number','boolean'].includes(typeof value)||typeof value==='string'&&(value.length>4096||secrets.some(s=>value.includes(s))))throw httpError('invalid_request');selected[pointer]=value;}
   // Do not return results obtained across a concurrent credential replacement.
   if(vault.revision(id)!==s.revision)throw httpError('invalid_request');result.selected=selected;
  }else await response.body?.cancel();return result;
 });}catch(error){httpFailure(error);}
}
