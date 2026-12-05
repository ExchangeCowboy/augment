import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {parseSkill} from '../../app/skills.ts';
const product=resolve(import.meta.dirname,'../..'),repo=resolve(product,'..');
for(const [mod,name,tool] of [['run-command','command-runner-use','run-command'],['edit-file','apply-patch-use','edit-file'],['web','web-research','web_search and web_read']])test('mapped guide describes mandatory current-turn loading: '+name,async()=>{
 const skill=parseSkill(await readFile(join(product,'mods',mod,'skills',name,'SKILL.md'),'utf8'));
 assert.match(skill.description,/Required/);assert.doesNotMatch(skill.description,/optional|required only/i);
 assert.ok(skill.content.includes(`load-skill({"name":"${name}"})`));assert.ok(skill.content.includes(tool));
});
test('supplemental reading-output stays optional and active docs do not contradict mapped prerequisites',async()=>{
 const supplemental=parseSkill(await readFile(join(product,'mods/run-command/skills/reading-output/SKILL.md'),'utf8'));assert.match(supplemental.description,/Optional/);
 for(const [file,stale] of [['design/REFERENCE.md',/Routine tools remain\s+directly usable|is the optional full/],['design/ARCHITECTURE.md',/optional reference, not an execution prerequisite|detailed web procedure lives in the optional/],['code/mods/web/README.md',/optional `web-research` guide/]] as const){
  assert.doesNotMatch(await readFile(join(repo,file),'utf8'),stale);
 }
 assert.match(await readFile(join(product,'app/prompts/harness.md'),'utf8'),/Only load-skill is exempt/);
});
