import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadPersonality} from '../../app/personality.ts';
test('fresh personality resolves existing configured name without rewriting custom identity or other owned blocks',async()=>{
 const root=await mkdtemp(join(tmpdir(),'configured-name-'));try{await mkdir(join(root,'identity'));await mkdir(join(root,'config'));const custom='# Custom identity\nKeep this guidance.\n<!-- augment:access:start -->\nCustom access block\n<!-- augment:access:end -->\n';await writeFile(join(root,'identity/augment.md'),custom);await writeFile(join(root,'config/augment.toml'),'agent_name="Ada Lovelace"\n');let context=await loadPersonality(join(root,'identity'));assert.match(context,/Your name is Ada Lovelace\./);assert(context.includes(custom.trim()));assert.equal(await readFile(join(root,'identity/augment.md'),'utf8'),custom);await writeFile(join(root,'config/augment.toml'),'agent_name="Grace"\n');context=await loadPersonality(join(root,'identity'));assert.match(context,/Your name is Grace\./);assert(!context.includes('Your name is Ada'));await writeFile(join(root,'config/augment.toml'),'agent_name=""\n');context=await loadPersonality(join(root,'identity'));assert(!context.includes('Your name is'));assert(context.includes('Keep this guidance.'));}finally{await rm(root,{recursive:true,force:true});}
});
