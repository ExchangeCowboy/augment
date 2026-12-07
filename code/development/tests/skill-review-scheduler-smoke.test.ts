import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Skills} from '../../app/skills.ts';
import {Tools} from '../../app/tools.ts';
import {captureReview,scheduleReviews,closeReviews,pendingReviews,REVIEW_QUIET_MS} from '../../app/skill-learning.ts';

// One bounded real scheduler check; production quiet time is not paid by routine suites.
test('actual scheduler drains once after the production quiet period without an owner turn',{timeout:20000},async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-review-smoke-'));let deadline:NodeJS.Timeout|undefined;
 try{
  await mkdir(join(root,'config'));await mkdir(join(root,'skills'));await mkdir(join(root,'workspace'));
  await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=3\n[skill_learning]\nbackground=true\n');
  await writeFile(join(root,'config/mods.toml'),'[mods]\nedit-file=true\n');
  const tools=new Tools({skills:new Skills(join(root,'skills'),''),cwd:join(root,'workspace')});tools.sessionId='smoke';
  captureReview(tools,[{role:'user',content:'Retain the owner procedure.',memoryId:'smoke'}]);let calls=0;const started=performance.now();
  await new Promise<void>((resolve,reject)=>{
   deadline=setTimeout(()=>reject(Error('Actual quiet scheduler did not run within its bound')),REVIEW_QUIET_MS+3000);
   scheduleReviews({tools,session:tools.sessionId,history:[],notice:()=>{},failure:reject,factory:()=>({async next(){calls++;try{assert.ok(performance.now()-started>=REVIEW_QUIET_MS-100);resolve();}catch(error){reject(error);}return {kind:'reply',message:'{"changes":[]}'};}})});
  });
  // Wait for the started job to commit, not another quiet interval.
  const end=Date.now()+1500;while(pendingReviews(root).length&&Date.now()<end)await new Promise(r=>setTimeout(r,10));
  assert.deepEqual(pendingReviews(root),[]);assert.equal(calls,1);
 }finally{clearTimeout(deadline);await closeReviews(root);await rm(root,{recursive:true,force:true});}
});
