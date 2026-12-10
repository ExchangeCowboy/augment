import {watch,writeFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {preserveInstallation} from '../../app/installation-state.ts';
import {migrateIdentity} from '../../app/identity-migration.ts';
const old=execFileSync('git',['show','789021db:code/identity/augment.md']);
const incoming=await readFile(new URL('../../identity/augment.md',import.meta.url));
const blocks=['name','access','clock'].map(name=>Buffer.from(`<!-- augment:${name}:start -->\r\nSynthetic ${name} 🦉\r\n<!-- augment:${name}:end -->`));
async function fixture(){const root=await mkdtemp(join(tmpdir(),'identity-migration-'));const installed=join(root,'installed'),stage=join(root,'stage');for(const dir of [installed,stage])await mkdir(join(dir,'identity'),{recursive:true});await writeFile(join(stage,'identity/augment.md'),incoming);return {root,installed,stage};}
test('installer preservation migrates only recognized stock, preserves block bytes, repeat and missing',async()=>{
 for(const before of [old,...blocks.map(b=>Buffer.concat([old,Buffer.from('\n'),b])),Buffer.concat([old,...blocks]),Buffer.from('Custom identity 🦉\n'),incoming,undefined]){
  const f=await fixture();try{
   if(before)await writeFile(join(f.installed,'identity/augment.md'),before);
   await preserveInstallation(f.installed,f.stage);
   const after=await readFile(join(f.stage,'identity/augment.md'));
   assert.deepEqual(after,before?migrateIdentity(before,incoming):incoming);
   if(before?.equals(old)||before?.includes(blocks[0]))assert.ok(after.subarray(0,incoming.length).equals(incoming));
   assert.deepEqual(migrateIdentity(after,incoming),after);
   if(before)assert.deepEqual(await readFile(join(f.installed,'identity/augment.md')),before);
  }finally{await rm(f.root,{recursive:true,force:true});}
 }
});
test('installer refuses concurrent identity edit at the preservation boundary',async()=>{
 const f=await fixture();let observer:ReturnType<typeof watch>|undefined;let edited=false;
 try{
  await writeFile(join(f.installed,'identity/augment.md'),old);
  await mkdir(join(f.installed,'memory'));await writeFile(join(f.installed,'memory/copy-window'),Buffer.alloc(4*1024*1024));
  observer=watch(join(f.stage,'identity'),(_event,name)=>{if(name==='augment.md'&&!edited){edited=true;writeFileSync(join(f.installed,'identity/augment.md'),'Concurrent owner edit\n');}});
  await assert.rejects(preserveInstallation(f.installed,f.stage),/Identity changed/);
  assert.ok(edited);assert.equal(await readFile(join(f.installed,'identity/augment.md'),'utf8'),'Concurrent owner edit\n');
 }finally{observer?.close();await rm(f.root,{recursive:true,force:true});}
});
test('installer rejects malformed or linked identities without writing source',async()=>{
 for(const before of [Buffer.concat([old,Buffer.from('<!-- augment:clock:start -->')]),Buffer.concat([old,blocks[0],blocks[0]]),Buffer.concat([old,Buffer.from('<!-- augment:name:start -->'),blocks[1],Buffer.from('<!-- augment:name:end -->')])]){
  const f=await fixture();try{await writeFile(join(f.installed,'identity/augment.md'),before);await assert.rejects(preserveInstallation(f.installed,f.stage),/managed identity/);assert.deepEqual(await readFile(join(f.installed,'identity/augment.md')),before);}finally{await rm(f.root,{recursive:true,force:true});}
 }
 const f=await fixture();try{await writeFile(join(f.root,'outside'),old);await symlink(join(f.root,'outside'),join(f.installed,'identity/augment.md'));await assert.rejects(preserveInstallation(f.installed,f.stage),/Unsafe identity/);assert.deepEqual(await readFile(join(f.root,'outside')),old);}finally{await rm(f.root,{recursive:true,force:true});}
});
