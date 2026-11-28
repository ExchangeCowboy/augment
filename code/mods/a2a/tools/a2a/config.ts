import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "../../../../app/dependencies/toml.ts";
import { validateAgentId, validateId } from "./events.ts";

export interface PeerConfig { agent_id:string; url:string; protocol_version:"1.0"; credential_env:string; inbound_credential_env?:string; channels:string[] }
export interface A2AConfig { enabled:boolean; inbound_enabled:boolean; backchatter_enabled:boolean; agent_id:string; bind_host:string; bind_port:number; incoming_policy:"queue_while_interactive"|"isolated_while_interactive"; max_workers:1; peers:Record<string,PeerConfig>; channels:Record<string,{members:string[]}> }
function object(v:unknown):Record<string,unknown> { if(!v || typeof v!=="object" || Array.isArray(v))throw new Error("Expected A2A settings table");return v as Record<string,unknown>; }
function keys(v:Record<string,unknown>,allowed:string[]) { if(Object.keys(v).some(k=>!allowed.includes(k)))throw new Error("Unknown A2A setting"); }
function strings(v:unknown):string[] { if(!Array.isArray(v)||!v.every(x=>typeof x==="string")||new Set(v).size!==v.length)throw new Error("Expected unique A2A names");return v; }
export function approvedUrl(value:unknown):URL {
 if(typeof value!=="string" || value.length>2048)throw new Error("Invalid peer URL");
 const url=new URL(value);
 if(url.username||url.password||url.search||url.hash||!(url.protocol==="https:" || url.protocol==="http:" && ["127.0.0.1","[::1]"].includes(url.hostname)))throw new Error("Peer requires HTTPS or an approved literal loopback tunnel, without URL credentials/query/fragment");
 return url;
}
export function parseA2AConfig(text:string):A2AConfig {
 const v=object(parse(text));keys(v,["enabled","inbound_enabled","backchatter_enabled","agent_id","bind_host","bind_port","incoming_policy","max_workers","peers","channels"]);
 for(const k of ["enabled","inbound_enabled","backchatter_enabled"])if(typeof v[k]!=="boolean")throw new Error("A2A flags must be booleans");
 validateAgentId(v.agent_id);
 if(v.bind_host!=="127.0.0.1" && v.bind_host!=="::1")throw new Error("Initial service binding must be loopback");
 if(!Number.isSafeInteger(v.bind_port)||Number(v.bind_port)<1024||Number(v.bind_port)>65535||!["queue_while_interactive","isolated_while_interactive"].includes(v.incoming_policy as string)||v.max_workers!==1)throw new Error("Invalid A2A service policy");
 const peers=object(v.peers??{}),channels=object(v.channels??{});
 for(const [name,input]of Object.entries(peers)){
  validateAgentId(name);const peer=object(input);keys(peer,["agent_id","url","protocol_version","credential_env","inbound_credential_env","channels"]);
  if(peer.agent_id!==name||name===v.agent_id||peer.protocol_version!=="1.0"||typeof peer.credential_env!=="string"||!/^AUGMENT_A2A_[A-Z0-9_]+$/.test(peer.credential_env))throw new Error("Invalid approved peer identity/version/credential reference");
  approvedUrl(peer.url);for(const channel of strings(peer.channels)){validateId(channel);if(!Object.hasOwn(channels,channel))throw new Error("Unknown peer channel");}
  if(peer.inbound_credential_env!==undefined&&(typeof peer.inbound_credential_env!=="string"||!/^AUGMENT_A2A_[A-Z0-9_]+$/.test(peer.inbound_credential_env)||peer.inbound_credential_env===peer.credential_env))throw new Error("Inbound credential requires a distinct directed environment reference");
  if(v.inbound_enabled&&peer.inbound_credential_env===undefined)throw new Error("Inbound peer credential reference required");
 }
 for(const [name,input]of Object.entries(channels)){
  validateId(name);const channel=object(input);keys(channel,["members"]);const members=strings(channel.members);
  if(!members.includes(v.agent_id as string))throw new Error("Channel must include local identity");
  for(const member of members){validateAgentId(member);if(member!==v.agent_id && (!Object.hasOwn(peers,member)||!strings(object(peers[member]).channels).includes(name)))throw new Error("Unknown or asymmetric channel member");}
  for(const [peerName,peer]of Object.entries(peers))if(strings(object(peer).channels).includes(name)&&!members.includes(peerName))throw new Error("Peer missing from channel membership");
 }
 return {...v,peers,channels} as unknown as A2AConfig;
}
export function loadA2AConfig(root:string):A2AConfig { return parseA2AConfig(readFileSync(join(root,"config","a2a.toml"),"utf8")); }
