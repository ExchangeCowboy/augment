import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtemp,readFile,rm,cp,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const script=resolve('install.sh');
for(const scenario of ['node-only','npm-only','both'])test(`Linux bootstrap apt arguments exactly match approved ${scenario} packages`,()=>{
 const result=spawnSync('python3',[resolve('development/tests/linux-apt-fixture.py'),scenario],{encoding:'utf8',timeout:30000});
 assert.equal(result.status,0,result.stdout+result.stderr);
});
test('Linux installer help is runnable without installing anything',()=>{
 const result=spawnSync('bash',[script,'--help'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/Linux terminal installer/);
});
test('Linux installer rejects noninteractive input instead of accepting approvals from a pipe',()=>{
 const result=spawnSync('bash',[script],{encoding:'utf8',input:'yes\n'});
 assert.equal(result.status,1);
 assert.match(result.stderr,/interactive terminal/);
});
test('Linux installer rejects obsolete security-check option without changing configuration',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-installer-refuse-'));
 try{
  const result=spawnSync(process.execPath,[resolve('app/install.ts'),'--security-check'],{env:{...process.env,AUGMENT_DATA_DIR:root},input:'n\n',encoding:'utf8'});
  assert.equal(result.status,1,result.stdout+result.stderr);
  assert.match(result.stderr,/Unknown installer option/);
  assert.doesNotMatch(result.stdout,/security levels|unsandboxed/i);
  const {readdir}=await import('node:fs/promises');assert.deepEqual(await readdir(root),[]);
 }finally{await rm(root,{recursive:true,force:true});}
});
