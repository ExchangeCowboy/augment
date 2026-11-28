import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {recovery} from '../../app/backup.ts';
import {updateAdmission} from '../../app/update-lifecycle.ts';

async function fixture(level:number,paths='',exclude=''){
 const root=await mkdtemp(join(tmpdir(),'augment-backup-terminal-'));
 for(const folder of ['app','config','identity','workspace'])await mkdir(join(root,folder));
 await writeFile(join(root,'app/cli.ts'),'synthetic code');await writeFile(join(root,'identity/augment.md'),'# fixture');await writeFile(join(root,'identity/soul.md'),'Name: Fixture');
 await writeFile(join(root,'config/augment.toml'),`[access]\nlevel=${level}\npaths=${JSON.stringify(paths)}\nexclude=${JSON.stringify(exclude)}\n`);
 return root;
}
test('default backup works at Levels 2, 3, 5, and installation-granted 4, including explicit exact collection',async()=>{
 for(const level of [2,3,5,4]){
  const root=await fixture(level,'.');const result=await recovery(root,'backup',level===5?join(root,'backup'):undefined,true);
  assert.equal(result.ok,true);assert.ok(result.path!.startsWith(join(root,'backup')+'/'));
  assert.equal(await readFile(join(result.path!,'app/cli.ts'),'utf8'),'synthetic code');
 }
});
test('restricted scopes remain enforced with owner guidance, no permission elevation or workspace fallback',async()=>{
 for(const [level,paths,exclude] of [[1,'',''],[4,'workspace',''],[3,'','backup']] as const){
  const root=await fixture(level,paths,exclude),before=await readFile(join(root,'config/augment.toml'),'utf8');
  await assert.rejects(recovery(root,'backup',undefined,true),/outside this permission scope|excluded by the selected filesystem policy/);
  assert.equal(await readFile(join(root,'config/augment.toml'),'utf8'),before);
 }
 const root=await fixture(3);await assert.rejects(recovery(root,'backup',join(root,'workspace/backups'),true),/Omit location/);
 await assert.rejects(recovery(root,'backup',join(root,'../outside'),true),/outside explicit scope/);
});
test('full-account mode supports both omitted default and an outside explicit parent',async()=>{
 const root=await fixture(5);assert.equal((await recovery(root,'backup',undefined,true)).ok,true);
 const other=await fixture(5),parent=await mkdtemp(join(tmpdir(),'augment-backup-outside-'));
 assert.equal((await recovery(other,'backup',parent,true)).ok,true);
});
test('admission names active backup, ignores departed owner and never removes another operation',async()=>{
 const previous=process.env.HOME,home=await mkdtemp(join(tmpdir(),'augment-admission-')),root=await fixture(3);process.env.HOME=home;
 try{
  const cache=join(home,'.cache/augment-bootstrap');await mkdir(cache,{recursive:true});const record=join(cache,'updating.json');
  const start=(await readFile('/proc/self/stat','utf8')).split(') ')[1].split(' ')[19];
  const active=JSON.stringify({root,pid:process.pid,start,operation:'backup'});await writeFile(record,active);
  assert.throws(()=>updateAdmission(root),/backup is in progress/);assert.equal(await readFile(record,'utf8'),active);
  await writeFile(record,JSON.stringify({root,pid:999999999,start:'0',operation:'backup'}));assert.doesNotThrow(()=>updateAdmission(root));
  await writeFile(record,'{');assert.throws(()=>updateAdmission(root),/unreadable/);assert.equal(await readFile(record,'utf8'),'{');
 }finally{process.env.HOME=previous;}
});
