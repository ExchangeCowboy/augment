import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {parseSkill} from '../../app/skills.ts';
const product=resolve(import.meta.dirname,'../..');
for(const [mod,name] of [['run-command','command-runner-use'],['edit-file','apply-patch-use'],['web','web-research'],['cortex','cortex-use']])test('usage guide remains valid optional reference: '+name,async()=>{
 const skill=parseSkill(await readFile(join(product,'mods',mod,'skills',name,'SKILL.md'),'utf8'));
 assert.doesNotMatch(skill.content,/Before .*call load-skill|current owner turn|requires.*guide before/);
});
test('ordinary harness and CLI advertise optional guide reading',async()=>{
 for(const file of ['app/prompts/harness.md','app/cli.ts'])assert.doesNotMatch(await readFile(join(product,file),'utf8'),/Only load-skill is exempt|Every model-facing tool requires|always required/);
});
