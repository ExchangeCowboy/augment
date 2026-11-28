import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {checkName,parseSkill,type Skills} from "../../app/skills.ts";
/** Test data authoring uses ordinary files, never a product saving API. */
export async function writeSkill(skills:Skills,name:string,description:string,body:string){
 checkName(name);const content=`---
name: ${name}
description: ${JSON.stringify(description)}
---

${body}
`;
 const skill=parseSkill(content);await mkdir(join(skills.root,name),{recursive:true});await writeFile(join(skills.root,name,"SKILL.md"),content);return skill;
}
