import {networkInterfaces} from 'node:os';
import {readFile} from 'node:fs/promises';
import {isIP} from 'node:net';
import {join} from 'node:path';
import {parse} from 'smol-toml';
export function privateIPv4(value:string):boolean {
 if(isIP(value)!==4)return false;
 const [a,b]=value.split('.').map(Number);return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;
}
export function validAuthority(value:string):boolean {
 if(typeof value!=='string'||value.length>260)return false;
 const match=/^([a-z0-9]+(?:[.-][a-z0-9]+)*):([1-9][0-9]{0,4})$/.exec(value);
 if(!match||Number(match[2])>65535)return false;
 const host=match[1];
 if(/^[0-9.]+$/.test(host))return privateIPv4(host)||host==='127.0.0.1';
 return host.split('.').every(part=>part.length<=63&&!part.startsWith('-')&&!part.endsWith('-'));
}
export async function loadWebUIConfig(directory:string):Promise<{bind:string;allowedHosts:string[];sessionSeconds:number;passwordRequired:boolean}> {
 let value:Record<string,unknown>={};
 try{value=parse(await readFile(join(directory,'webui.toml'),'utf8')) as Record<string,unknown>;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 if(Object.keys(value).some(k=>!['bind','allowed_hosts','session_lifetime_seconds','require_password'].includes(k)))throw Error('Unknown webui.toml setting');
 if(value.require_password!==undefined&&typeof value.require_password!=='boolean')throw Error('require_password must be true or false');
 const inputBind=value.bind??'auto',allowed=value.allowed_hosts??[],seconds=value.session_lifetime_seconds??28800;
 if(typeof inputBind!=='string'||!Array.isArray(allowed)||allowed.length>32||allowed.some(x=>typeof x!=='string'||!validAuthority(x))||typeof seconds!=='number'||!Number.isInteger(seconds)||seconds<1||seconds>43200)throw Error('Invalid webui.toml settings');
 let bind:string=inputBind;
 if(bind==='auto'){
  const interfaces=networkInterfaces();let defaultInterface:string|undefined;
  try{const routes=(await readFile('/proc/net/route','utf8')).trim().split('\n').slice(1).map(x=>x.trim().split(/\s+/));defaultInterface=routes.find(x=>x[1]==='00000000'&&(parseInt(x[3],16)&1)!==0)?.[0];}catch{/* Non-Linux: require a single private address. */}
  const candidates=Object.entries(interfaces).flatMap(([name,items])=>items?.filter(x=>!x.internal&&x.family==='IPv4'&&privateIPv4(x.address)&&(!defaultInterface||name===defaultInterface)).map(x=>x.address)??[]);
  if(candidates.length!==1)throw Error('Cannot select one private LAN interface; set bind in config/webui.toml');
  bind=candidates[0];
 }
 if(!privateIPv4(bind)&&bind!=='127.0.0.1')throw Error('Web UI bind must be RFC1918 IPv4 or explicit 127.0.0.1');
 return {bind,allowedHosts:allowed as string[],sessionSeconds:seconds,passwordRequired:value.require_password!==false};
}
