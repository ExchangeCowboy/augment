import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findCodex } from '../../app/providers/codex-path.ts';

test('Augment bundled native Codex precedes PATH; explicit override still wins',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'augment-codex-'));
 try {
  const fallback=join(directory,'codex');await writeFile(fallback,'fixture');
  const bundled=findCodex({env:{PATH:directory}});
  assert.notEqual(bundled,fallback);
  assert.match(bundled,/@openai[/\\]codex-/);
  assert.equal(findCodex({env:{PATH:directory,AUGMENT_CODEX_BIN:fallback}}),fallback);
 }finally{await rm(directory,{recursive:true,force:true});}
});
