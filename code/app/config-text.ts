import {parse, stringify} from 'smol-toml';

export const SKILL_LEARNING_COMMENTS = `# Automatic reusable skill learning: true = on, false = off; omitted values default true.
# These switches are independent; onboarding's one answer sets both together.
# Neither switch disables reading skills or explicitly requested skill edits.
# foreground: create/improve skills during ordinary authorized work.
# background: review outstanding material every 10 model decisions (reply preparations included),
# or after 15 seconds quiet. Pending review resumes on next launch; never replays tasks.
# Periodic checks start after response delivery; the universal quiet check also covers
# below-threshold material. This is distinct from any future managed-local idle gate.
# No inference supervisor is integrated; ordinary LAN endpoints remain normal routes.
`;
/** Lossless edits of this config's scalar settings. Unknown owner comments survive.
 * Reject unsupported changed constructs rather than silently reserialize the file. */
export function configText(source:string, desired:Record<string,any>, options:{refreshGuidance?:boolean}={}):string {
 const original=parse(source) as Record<string,any>;
 const lines=source.split(/\r?\n/),nl=source.includes('\r\n')?'\r\n':'\n';
 const section=(line:string):string|undefined=>{if(!/^\s*\[/.test(line))return undefined;try{const d=parse(line+'\n__augment_probe = true');const keys=Object.keys(d);if(keys.length===1&&typeof d[keys[0]]==='object'&&Object.hasOwn(d[keys[0]] as object,'__augment_probe'))return keys[0];}catch{}return undefined;};
 for(const table of new Set([...Object.keys(original),...Object.keys(desired)])) {
  if(JSON.stringify(original[table])===JSON.stringify(desired[table]))continue;
  const object=desired[table]!==null&&typeof desired[table]==='object';
  if(!object&&typeof original[table]==='object')throw Error('Unsupported config table removal; nothing saved.');
  let start=object?lines.findIndex(line=>section(line)===table):-1;
  if(object&&start<0){lines.push('',`[${table}]`);start=lines.length-1;}
  let end=object?start+1:0;while(end<lines.length&&!/^\s*\[/.test(lines[end]))end++;
  const keys=object?new Set([...Object.keys(original[table]??{}),...Object.keys(desired[table])]):new Set([table]);
  for(const key of keys){
   const before=object?original[table]?.[key]:original[table],value=object?desired[table][key]:desired[table];
   if(JSON.stringify(before)===JSON.stringify(value))continue;
   if(value!==undefined&&typeof value==='object')throw Error('Unsupported nested config edit; nothing saved.');
   let found=-1;
   for(let i=object?start+1:0;i<end;i++){
    const m=/^(\s*(?:[A-Za-z0-9_-]+|"(?:[^"\\]|\\.)*"|'[^']*')\s*=\s*)(.*)$/.exec(lines[i]);if(!m)continue;
    let parsed:Record<string,any>;try{parsed=parse(lines[i]) as any;}catch{continue;}
    if(Object.keys(parsed)[0]!==key)continue;
    if(found>=0)throw Error('Duplicate config assignment; nothing saved.');found=i;
    if(value===undefined){lines[i]='';continue;}
    const tail=/^(?:"(?:[^"\\]|\\.)*"|'[^']*'|true|false|[+-]?[0-9_]+)(\s*(?:#.*)?)$/.exec(m[2]);
    if(!tail)throw Error('Unsupported changed config value; nothing saved.');
    lines[i]=m[1]+JSON.stringify(value)+tail[1];
   }
   if(found<0&&value!==undefined){lines.splice(end,0,`${key} = ${JSON.stringify(value)}`);end++;}
  }
 }
 let result=lines.join(nl);
 // Validate semantically rather than relying on spelling of headers or keys.
 if(JSON.stringify(parse(stringify(parse(result))))!==JSON.stringify(parse(stringify(desired as any)))){
  const a=parse(result),b=parse(stringify(desired as any));
  const sorted=(x:any):any=>x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
  if(JSON.stringify(sorted(a))!==JSON.stringify(sorted(b)))throw Error('Config edit validation failed; nothing saved.');
 }
 if(options.refreshGuidance===false)return result;
 // Refresh only exact source-owned legacy explanations, never arbitrary owner comments.
 const known=[
  ['# background: review completed work after 15 model/tool-loop iterations (not seconds).','# background: review outstanding material every 10 model decisions (reply preparations included),\n# or after 15 seconds quiet. Pending review resumes on next launch; never replays tasks.'],
  ['# Review completed work after 15 model/tool-loop iterations, not 15 seconds.','# Review outstanding material every 10 model decisions (reply preparations included),\n# or after 15 seconds quiet. Pending review resumes on next launch; never replays tasks.'],
  ['# Normal provider routes review immediately after response delivery. Only an actual\n# harness-managed inference route would wait for 15 seconds quiet and server idle;\n# Augment currently has no such supervisor integration (LAN endpoints are normal).',"# Periodic checks start after response delivery; the universal quiet check also covers\n# below-threshold material. This is distinct from any future managed-local idle gate.\n# No inference supervisor is integrated; ordinary LAN endpoints remain normal routes."],
  ['# Normal routes start after response delivery. Only an actual harness-managed\n# inference route waits 15 seconds quiet and server idle. Augment has no such\n# supervisor integration yet; ordinary LAN endpoints are not managed-local.',"# Periodic checks start after response delivery; the universal quiet check also covers\n# below-threshold material. This is distinct from any future managed-local idle gate.\n# No inference supervisor is integrated; ordinary LAN endpoints remain normal routes."],
 ];
 for(const [old,current] of known)result=result.replaceAll(old.replaceAll('\n',nl),current.replaceAll('\n',nl));
 if(!result.includes('# Automatic reusable skill learning:'))result+=nl+SKILL_LEARNING_COMMENTS.replaceAll('\n',nl);
 return result;
}
