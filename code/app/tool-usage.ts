import type {Skill} from './skills.ts';
import type {ToolSpec} from './types.ts';
export const bootstrapDescription='Bootstrap: call load-skill({"name":"exact-skill-name"}) to read full instructions. This is the only tool exempt from usage-skill loading. Reload each owner turn and after edits.';
export function usageSkills(tool:Pick<ToolSpec,'name'|'usageSkill'>,additional:string[]=[]):string[]{
 if(tool.name==='load-skill')return [];
 const name=tool.usageSkill;
 if(typeof name!=='string'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)||name.length>63)throw Error(`Tool ${tool.name} has no valid usageSkill metadata. Ask its author to set usageSkill in tool.json and provide a directly loadable SKILL.md; no operation was executed.`);
 return [...new Set([name,...additional])];
}
export function usageInstructions(names:string[]):string{return names.map(name=>`load-skill({"name":${JSON.stringify(name)}})`).join(' and ');}
/** Only the explicit reader writes loaded. Discovery and freshness checks never do. */
export async function requireUsageSkills(names:string[],state:{readerEnabled:boolean;loaded:Map<string,string>;load:(name:string)=>Promise<Skill>}):Promise<void>{
 if(!state.readerEnabled)throw Error('Required capability load-skill is disabled. Ask the owner to enable the reader and restart; no operation was executed.');
 for(const name of new Set(names)){
  let skill:Skill;
  try{skill=await state.load(name);}catch{throw Error(`Required usage guide ${name} is missing, disabled or invalid. Ask the owner to restore the guide, then call ${usageInstructions([name])}; no operation was executed.`);}
  if(state.loaded.get(name)!==skill.hash)throw Error(`First call ${usageInstructions([name])} in this owner turn; reload after guide changes. No operation was executed.`);
 }
}
