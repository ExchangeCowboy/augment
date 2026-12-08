import type { ToolSpec } from "./types.ts";
import type { Arguments } from "./types.ts";
export function fields(args: Arguments, names: string[]): void {
  if (Object.keys(args).some(key => !names.includes(key)) || names.some(key => typeof args[key] !== "string" || !(args[key] as string).trim())) throw new Error(`Expected nonempty string arguments: ${names.join(", ")}.`);
}

/** Match advertised schemas without coercing strings, dropping keys or repairing JSON. */
export function matches(value: unknown, s: Schema): boolean {
  if (s.anyOf && !s.anyOf.some((child: Schema) => matches(value, child))) return false;
  if (s.enum && !s.enum.some((v: unknown) => JSON.stringify(v) === JSON.stringify(value))) return false;
  if (Object.hasOwn(s, "const") && JSON.stringify(value) !== JSON.stringify(s.const)) return false;
  if (s.type) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t: string) => t === "null" ? value === null : t === "object" ? object(value) : t === "array" ? Array.isArray(value) : t === "integer" ? Number.isInteger(value) : t === "number" ? typeof value === "number" && Number.isFinite(value) : typeof value === t)) return false;
  }
  if (object(value)) {
    if ((s.required ?? []).some((key: string) => !Object.hasOwn(value, key))) return false;
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(s.properties ?? {}, key)) { if (!matches(child, s.properties[key])) return false; }
      else if (s.additionalProperties === false) return false;
      else if (object(s.additionalProperties) && !matches(child, s.additionalProperties)) return false;
    }
  }
  if (Array.isArray(value) && ((s.minItems !== undefined && value.length < s.minItems) || (s.maxItems !== undefined && value.length > s.maxItems) || (s.items && value.some(v => !matches(v, s.items))))) return false;
  if (typeof value === "string" && ((s.minLength !== undefined && [...value].length < s.minLength) || (s.maxLength !== undefined && [...value].length > s.maxLength))) return false;
  if (typeof value === "number" && ((s.minimum !== undefined && value < s.minimum) || (s.maximum !== undefined && value > s.maximum))) return false;
  return true;
}

type Schema=Record<string,any>;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
/** Schema paths and expectations only; never include rejected values. */
export function argumentIssues(value:unknown,s:Schema,path='arguments'):string[]{
 const issues:string[]=[];
 if(s.type==='object'){
  if(!object(value))return [path+': expected object'];
  for(const key of s.required??[])if(!Object.hasOwn(value,key))issues.push(path+'.'+key+': required');
  for(const [key,v]of Object.entries(value)){
   if(Object.hasOwn(s.properties??{},key))issues.push(...argumentIssues(v,s.properties[key],path+'.'+key));
   else if(s.additionalProperties===false)issues.push(path+(['id','revision','action','title','target','username','password','approved','reference','type','friendlyname','host','port','query','command','timeout_ms','old_fingerprint','new_fingerprint'].includes(key)?'.'+key:'')+': unsupported field (only '+Object.keys(s.properties??{}).join(', ')+' allowed)');
  }
 }else if(s.type==='string'){
  if(typeof value!=='string')issues.push(path+': expected string');
  else if((s.minLength!==undefined&&value.length<s.minLength)||(s.maxLength!==undefined&&value.length>s.maxLength)||/[\x00-\x1f\x7f]/.test(value))issues.push(path+': expected '+(s.minLength??0)+'–'+(s.maxLength??'unbounded')+' characters without control characters');
 }else if(s.type==='integer'&&(!Number.isSafeInteger(value)||(s.minimum!==undefined&&(value as number)<s.minimum)||(s.maximum!==undefined&&(value as number)>s.maximum)))issues.push(path+': expected safe integer '+(s.minimum??'')+'–'+(s.maximum??Number.MAX_SAFE_INTEGER));
 if(s.enum&&!s.enum.includes(value))issues.push(path+': expected '+s.enum.join(' or '));
 return issues;
}
export function argumentFeedback(spec:ToolSpec,issues:string[]):string{
 return 'Invalid '+spec.name+' call. '+issues.join('; ')+'. This call executed no tool and made no change; earlier actions may have completed. Correct syntax: '+JSON.stringify(spec.parameters)+'. '+spec.description+' Inspect prior results; never replay an uncertain mutation.';
}
