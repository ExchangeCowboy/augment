import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {loadPersonality} from '../../app/personality.ts';

const product=resolve(import.meta.dirname,'../..');
test('fresh Augments automatically receive and load the approved generic identity',async()=>{
 const root=await mkdtemp(join(tmpdir(),'approved-identity-'));
 try{
  const expected=await readFile(join(product,'identity/augment.md'),'utf8');
  assert.equal(createHash('sha256').update(expected).digest('hex'),'275693747745ca4a15de24c2edcbb8f7b0fc367a8dc3d2dcae7d96c8005ecfc8');
  assert.doesNotMatch(expected,/^Your name is /m);
  await initializeData(product,root);
  assert.equal(await readFile(join(root,'identity/augment.md'),'utf8'),expected);
  assert.match(await loadPersonality(join(root,'identity')),/Be a capable working partner/);
  await writeFile(join(root,'identity/augment.md'),'Custom agent identity\n');
  await initializeData(product,root);
  assert.equal(await readFile(join(root,'identity/augment.md'),'utf8'),'Custom agent identity\n');
 }finally{await rm(root,{recursive:true,force:true});}
});
