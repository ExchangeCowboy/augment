import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {request as http} from 'node:http';
import {request as https} from 'node:https';
import {Readable} from 'node:stream';

// Only these fixed messages cross the private consumer boundary. Never include a
// URL, native exception, response body, header or credential in an error result.
const messages={
 invalid_url:'Saved HTTP target must be an absolute URL without embedded credentials or a fragment.',
 invalid_protocol:'HTTP consumers require an http:// or https:// target.',
 http_endpoint_policy:'Plain HTTP requires a loopback or private LAN address; every hostname answer must be private. Use HTTPS for public endpoints.',
 invalid_request:'Invalid HTTP method, body, API path or selected response fields.',
 session_required:'No current session for this origin. Run http-login again.',
 invalid_response:'HTTP response is invalid, too large or unsafe to return.',
 tls_trust:'TLS certificate verification failed. Trust a valid certificate chain and check the saved hostname; TLS verification was not bypassed.',
 tls_failure:'TLS negotiation failed. Check the HTTPS endpoint and its TLS configuration.',
 dns_failure:'HTTP hostname could not be resolved. Check the saved hostname and DNS.',
 timeout:'HTTP request timed out. The remote outcome may be unknown; do not blindly replay a write.',
 unreachable:'HTTP endpoint could not be reached. Check the address, port, listener and network route.',
 request_failed:'HTTP request failed. The remote outcome may be unknown; do not blindly replay a write.',
 auth_rejected:'HTTP endpoint rejected authentication or access (401/403). Check the saved login and account permissions.',
 redirect_blocked:'HTTP endpoint returned a redirect. It was not followed and credentials were not forwarded; save the intended final endpoint.',
 http_rejected:'HTTP endpoint returned an unsuccessful status. Check the status and request metadata; response content is withheld.'
} as const;
type Code=keyof typeof messages;
class HTTPError extends Error {code:Code;constructor(code:Code){super(messages[code]);this.code=code;}}
export const httpError=(code:Code)=>new HTTPError(code);
export function httpDiagnostic(error:unknown){return error instanceof HTTPError?{code:error.code,message:messages[error.code]}:undefined;}
export function httpStatus(status:number){const code:Code|undefined=[401,403].includes(status)?'auth_rejected':status>=300&&status<400?'redirect_blocked':status>=400?'http_rejected':undefined;return code?{code,message:messages[code]}:undefined;}
export function httpTarget(value:string){
 let url:URL;try{url=new URL(value);}catch{throw httpError('invalid_url');}
 if(!['http:','https:'].includes(url.protocol))throw httpError('invalid_protocol');
 if(url.username||url.password||url.hash)throw httpError('invalid_url');
 return url;
}
/** RFC1918, IPv4 loopback, IPv6 loopback and unique-local only. No link-local,
 * unspecified, mapped-IPv4 or public ranges. URL parsing canonicalizes IP literals. */
export function privateAddress(address:string){
 if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return a===127||a===10||a===172&&b>=16&&b<=31||a===192&&b===168;}
 return isIP(address)===6&&(address==='::1'||/^f[cd][0-9a-f]{2}:/i.test(address));
}
function networkError(error:unknown){
 if(error instanceof HTTPError)return error;
 let e:any=error;
 for(let n=0;e&&n<4;n++,e=e.cause){
  const c=e.code;
  if(['CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID','CERT_REVOKED','INVALID_CA'].includes(c))return httpError('tls_trust');
  if(typeof c==='string'&&(c.startsWith('ERR_TLS_')||c.startsWith('ERR_SSL_')))return httpError('tls_failure');
  if(['ENOTFOUND','EAI_AGAIN','EAI_FAIL'].includes(c))return httpError('dns_failure');
  if(['ETIMEDOUT','ABORT_ERR'].includes(c)||['TimeoutError','AbortError'].includes(e.name))return httpError('timeout');
  if(['ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','EADDRNOTAVAIL'].includes(c))return httpError('unreachable');
 }
 return httpError('request_failed');
}
/** Resolve HTTP hosts once, validate every answer, then connect to a pinned
 * answer. Never validate DNS and let a second lookup choose a public address.
 * HTTPS keeps Node's normal chain + hostname verification. Neither follows redirects. */
export async function httpFetch(url:URL,init:{method:string,headers:Record<string,string>,body?:string}){
 if(!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(init.method)||(['GET','HEAD'].includes(init.method)&&init.body!==undefined))throw httpError('invalid_request');
 const signal=AbortSignal.timeout(10000);
 try{
  let pinned:{address:string,family:number}|undefined;
  if(url.protocol==='http:'){
   const host=url.hostname.replace(/^\[|\]$/g,'');
   const answers=isIP(host)?[{address:host,family:isIP(host)}]:await Promise.race([lookup(host,{all:true}),new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(httpError('timeout')),{once:true}))]);
   if(!answers.length||answers.some(a=>!privateAddress(a.address)))throw httpError('http_endpoint_policy');
   pinned=answers[0];
  }
  return await new Promise<Response>((resolve,reject)=>{
   const req=(url.protocol==='https:'?https:http)(url,{method:init.method,headers:init.headers,signal,agent:false,...(pinned?{lookup:(_host:any,options:any,callback:any)=>options.all?callback(null,[pinned]):callback(null,pinned!.address,pinned!.family)}:{})},res=>{
    // Response headers/body remain runtime-private. Do not let the Response
    // constructor reinterpret a redirect or perform any additional request.
    const status=res.statusCode??500;
    if(status<200||status>599){res.destroy();reject(httpError('invalid_response'));return;}
    const empty=init.method==='HEAD'||[204,205,304].includes(status);
    if(empty)res.resume();
    resolve(new Response(empty?null:Readable.toWeb(res) as ReadableStream,{status}));
   });
   req.on('error',e=>reject(networkError(e)));
   req.end(init.body);
  });
 }catch(error){throw networkError(error);}
}
export function httpFailure(error:unknown):never{if(error instanceof HTTPError)throw error;throw networkError(error);}
