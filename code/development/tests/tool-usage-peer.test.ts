import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runPeerTask} from '../../mods/a2a/tools/a2a/runner.ts';
import type {Action} from '../../app/types.ts';
test('restricted A2A task tools work without prior guide and explicit reader stays task-only',async()=>{
 const root=await mkdtemp(join(tmpdir(),'usage-peer-'));try{
  await mkdir(join(root,'config'));await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\na2a=true\n');await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\n');
  const actions:Action[]=[{kind:'tool',tool:'task_write',arguments:{name:'blocked.txt',text:'blocked'}},{kind:'tool',tool:'load-skill',arguments:{name:'a2a-task-use'}},{kind:'tool',tool:'task_write',arguments:{name:'allowed.txt',text:'allowed'}},{kind:'reply',message:'done'}];
  const result=await runPeerTask(root,'guide-fixture','Synthetic task',()=>({next:async input=>{
   assert.match(input.instructions,/Communication surface: peer\n/);
   assert.doesNotMatch(input.instructions,/Communication surface: TUI/);
   assert.ok(input.tools.some(t=>t.name==='load-skill'));
   if(actions.length===3){assert.equal(existsSync(join(root,'workspace/a2a/guide-fixture/blocked.txt')),true);assert.equal(JSON.parse(input.history.at(-1)!.content).ok,true);}
   return actions.shift()!;
  }}),()=>false);
  assert.equal(result.state,'TASK_STATE_COMPLETED');assert.equal(existsSync(join(root,'workspace/a2a/guide-fixture/allowed.txt')),true);
 }finally{await rm(root,{recursive:true,force:true});}
});
