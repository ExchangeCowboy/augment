import {createHash} from 'node:crypto';

// Keep recognition identical to identity_migration.py (normal Linux updater).
const old='3b8628015dcf811c0aed1b015fff97ed5a625190cb9114baeda2ecd43aeade08';
const approved='275693747745ca4a15de24c2edcbb8f7b0fc367a8dc3d2dcae7d96c8005ecfc8';
const hash=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
/** Only exact previous stock is replaceable; managed blocks remain byte-exact. */
export function migrateIdentity(before:Buffer,incoming:Buffer):Buffer {
  if(hash(incoming)!==approved)return before;
  // latin1 is a reversible byte mapping; do not decode/re-encode owner UTF-8.
  const text=before.toString('latin1'),tokens=/<!-- augment:(name|access|clock):(start|end) -->/g;
  const blocks:Buffer[]=[],pieces:Buffer[]=[],seen=new Set<string>();
  let opened:{name:string;start:number}|undefined,cursor=0;
  for(const match of text.matchAll(tokens)){
    const [token,name,edge]=match,index=match.index;
    if(edge==='start'){
      if(opened||seen.has(name))throw Error('Malformed managed identity blocks; identity unchanged.');
      opened={name,start:index};seen.add(name);pieces.push(before.subarray(cursor,index));
    }else{
      if(!opened||opened.name!==name)throw Error('Malformed managed identity blocks; identity unchanged.');
      blocks.push(before.subarray(opened.start,index+token.length));cursor=index+token.length;opened=undefined;
    }
  }
  if(opened)throw Error('Malformed managed identity blocks; identity unchanged.');
  pieces.push(before.subarray(cursor));
  const base=Buffer.concat(pieces).toString('latin1').replace(/^[\x09-\x0d\x20]+|[\x09-\x0d\x20]+$/g,'');
  if(hash(Buffer.from(base,'latin1'))!==old)return before;
  return blocks.length?Buffer.concat([incoming,Buffer.from('\n'),...blocks.flatMap((block,i)=>i?[Buffer.from('\n\n'),block]:[block]),Buffer.from('\n')]):incoming;
}
