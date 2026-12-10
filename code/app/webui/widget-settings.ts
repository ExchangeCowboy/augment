import {readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
export type Widget=string;
export type Dock=Widget|{axis:'x'|'y';ratio:number;first:Dock;second:Dock};
export type Appearance={color:string;abbreviation:string};
export type WidgetSettings={revision:number;layout:Dock;appearances:Record<string,Appearance>;panels?:{left:boolean;right:boolean}};
export const colors=['#f97316','#ef4444','#f59e0b','#eab308','#84cc16','#22c55e','#14b8a6','#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef','#ec4899','#94a3b8'];
export function defaults():WidgetSettings{return {revision:0,layout:{axis:'x',ratio:0.17,first:'conversations',second:{axis:'x',ratio:0.745,first:'chat',second:'activity'}},appearances:{},panels:{left:false,right:false}};}
export function validateSettings(value:unknown,additionalWidgets:ReadonlySet<string>=new Set()):asserts value is WidgetSettings{
 const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
 if(!object(value)||!['appearances,layout,revision','appearances,layout,panels,revision'].includes(Object.keys(value).sort().join(','))||!Number.isSafeInteger(value.revision)||Number(value.revision)<0||Number(value.revision)>=Number.MAX_SAFE_INTEGER)throw Error('Invalid widget settings');
 if(value.panels!==undefined&&(!object(value.panels)||Object.keys(value.panels).sort().join(',')!=='left,right'||typeof value.panels.left!=='boolean'||typeof value.panels.right!=='boolean'))throw Error('Invalid panel preferences');
 const seen=new Set<string>();
 const allowed=new Set(['chat','agents','conversations','activity','backchatter','memory-map',...additionalWidgets]);
 const walk=(v:unknown,depth:number)=>{if(depth>5)throw Error('Layout too deep');if(typeof v==='string'){if(!allowed.has(v)||seen.has(v))throw Error('Invalid or duplicate widget');seen.add(v);return;}if(!object(v)||Object.keys(v).sort().join(',')!=='axis,first,ratio,second'||!['x','y'].includes(v.axis as string)||typeof v.ratio!=='number'||!Number.isFinite(v.ratio)||v.ratio<0.1||v.ratio>0.9)throw Error('Invalid divider');walk(v.first,depth+1);walk(v.second,depth+1);};walk(value.layout,0);if(!seen.has('chat'))throw Error('Conversation must remain reachable');
 if(!object(value.appearances)||Object.keys(value.appearances).length>128)throw Error('Invalid appearances');
 for(const [id,a]of Object.entries(value.appearances)){if(!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id)||!object(a)||Object.keys(a).sort().join(',')!=='abbreviation,color'||!colors.includes(a.color as string)||typeof a.abbreviation!=='string'||!/^[A-Za-z0-9]{1,2}$/.test(a.abbreviation))throw Error('Invalid agent appearance');}
}
/** Serialized, atomic single-file preferences under the existing exclusive WebUI owner lock. */
export function widgetSettings(directory:string,additionalWidgets:ReadonlySet<string>=new Set()){
 const path=join(directory,'widgets.json');let queue=Promise.resolve();
 async function get():Promise<WidgetSettings>{try{const value=JSON.parse(await readFile(path,'utf8'));validateSettings(value,additionalWidgets);return {...value,panels:value.panels??{left:false,right:false}};}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return defaults();throw error;}}
 function save(value:unknown):Promise<WidgetSettings>{validateSettings(value,additionalWidgets);const snapshot=structuredClone(value);let result!:WidgetSettings;const next=queue.catch(()=>{}).then(async()=>{const current=await get();if(snapshot.revision!==current.revision)throw Object.assign(Error('Layout changed in another browser. Reload settings before saving.'),{status:409});result={...snapshot,panels:snapshot.panels??current.panels,revision:current.revision+1};await writeFile(path+'.tmp',JSON.stringify(result),{mode:0o600});await rename(path+'.tmp',path);});queue=next;return next.then(()=>result);}
 return {get,save};
}
