import {readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
export type EffectSettings={revision:number;enabled:boolean;preset:'mixed'|'clean'|'orange'|'binary';duration:number};
export const defaultEffects=():EffectSettings=>({revision:0,enabled:true,preset:'mixed',duration:800});
export function validateEffects(value:unknown):asserts value is EffectSettings{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid text effects');
 const v=value as Record<string,unknown>;
 if(Object.keys(v).sort().join(',')!=='duration,enabled,preset,revision'||!Number.isSafeInteger(v.revision)||Number(v.revision)<0||Number(v.revision)>=Number.MAX_SAFE_INTEGER||typeof v.enabled!=='boolean'||!['mixed','clean','orange','binary'].includes(v.preset as string)||!Number.isInteger(v.duration)||Number(v.duration)<50||Number(v.duration)>3000)throw Error('Invalid text effects');
}
/** Independent revision prevents an effects save from overwriting widget edits. */
export function effectSettings(directory:string){
 const path=join(directory,'effects.json');let queue=Promise.resolve();
 async function get():Promise<EffectSettings>{try{const value=JSON.parse(await readFile(path,'utf8'));if(value&&typeof value==='object'&&!Array.isArray(value)&&[undefined,null,''].includes(value.preset))value.preset='mixed';validateEffects(value);return value.preset==='orange'?{...value,preset:'clean'}:value;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return defaultEffects();throw error;}}
 function save(value:unknown):Promise<EffectSettings>{validateEffects(value);const snapshot=structuredClone(value);let result:EffectSettings;const next=queue.catch(()=>{}).then(async()=>{const current=await get();if(snapshot.revision!==current.revision)throw Object.assign(Error('Text effects changed in another browser. Reload settings before saving.'),{status:409});result={...snapshot,preset:snapshot.preset==='orange'?'clean':snapshot.preset,revision:current.revision+1};await writeFile(path+'.tmp',JSON.stringify(result),{mode:0o600});await rename(path+'.tmp',path);});queue=next;return next.then(()=>result);}
 return {get,save};
}
