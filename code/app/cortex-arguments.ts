import type {Arguments} from './types.ts';
export const cortexActionFields:Record<string,string[]>={search:['query'],read:['path','start_line','start_column'],create:['path','content'],update:['path','revision','old_text','new_text'],delete:['path','revision']};
/** Inert action metadata shared by wire decoding and dispatch; never opens stores. */
export function cortexArguments(args:Arguments):Arguments {
 const fields=typeof args.action==='string'&&Object.hasOwn(cortexActionFields,args.action)?cortexActionFields[args.action]:undefined;
 if(!fields)throw Error('Expected Cortex action search, read, create, update, or delete.');
 const known=new Set(['action',...Object.values(cortexActionFields).flat()]);
 if(Object.keys(args).some(key=>!known.has(key)))throw Error('Unknown Cortex argument; use only declared action fields.');
 return Object.fromEntries(Object.entries(args).filter(([key])=>key==='action'||fields.includes(key)));
}
