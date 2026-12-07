import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rename,lstat,symlink,readlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {modDataDirectory,migrateModPackages} from '../../app/mod-data.ts';
import {AccessPolicy} from '../../app/access.ts';
import {Vault} from '../../mods/password-vault/store.ts';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {ModRegistry} from '../../app/mods.ts';
import {cp} from 'node:fs/promises';
import {Agent} from '../../app/agent.ts';
import {DatabaseSync} from 'node:sqlite';
test('mod data migration preserves key and vault function; never recreates old paths',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-mod-state-'));await mkdir(join(root,'private'),{mode:0o700});
 const first=new Vault(root),record=first.save({title:'test',target:'https://example.test',username:'owner',password:'synthetic-password'});first.close();
 const key=await readFile(join(root,'data/password-vault/key'));
 await rename(join(root,'data/password-vault'),join(root,'private/password-vault'));
 const migrated=new Vault(root);assert.equal(migrated.get(record.id)?.title,'test');migrated.use(record.id,c=>assert.equal(c.password,'synthetic-password'));migrated.close();
 assert.deepEqual(await readFile(join(root,'data/password-vault/key')),key);await assert.rejects(lstat(join(root,'private/password-vault')),{code:'ENOENT'});
 await mkdir(join(root,'private/password-vault'),{mode:0o700});assert.throws(()=>new Vault(root),/Both legacy and current/);
});
test('diagnostic directory move and case-conflict refusal do not merge',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-mod-layout-'));await mkdir(join(root,'diagnostics'),{mode:0o700});await writeFile(join(root,'diagnostics/owner'),'evidence');
 assert.equal(await readFile(join(modDataDirectory(root,'diagnostics','diagnostics'),'owner'),'utf8'),'evidence');await assert.rejects(lstat(join(root,'diagnostics')),{code:'ENOENT'});
 await mkdir(join(root,'Mods'));migrateModPackages(root);assert.ok((await lstat(join(root,'mods'))).isDirectory());await mkdir(join(root,'Mods'));assert.throws(()=>migrateModPackages(root),/Both Mods/);
});
test('vault data and opaque backup snapshots remain inaccessible below full-account mode',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-recovery-policy-'));await mkdir(join(root,'config'));await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=3\n');
 const policy=new AccessPolicy(root);assert.throws(()=>policy.check(join(root,'data/password-vault/key')));assert.throws(()=>policy.check(join(root,'backup/FixtureAgent/key')));
});
test('dedicated database migration refuses live legacy writers and retains core memory',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-mod-database-'));await mkdir(join(root,'memory'));
 await writeFile(join(root,'memory/mainmemory.db'),'core memory sentinel');const db=new DatabaseSync(join(root,'memory/a2a.db'));db.exec('PRAGMA journal_mode=WAL; CREATE TABLE owner(v); INSERT INTO owner VALUES (17)');
 assert.throws(()=>modDataDirectory(root,'a2a'),/live writer/);db.close();
 const data=modDataDirectory(root,'a2a'),moved=new DatabaseSync(join(data,'a2a.db'));assert.equal(moved.prepare('SELECT v FROM owner').get()!.v,17);moved.close();
 assert.equal(await readFile(join(root,'memory/mainmemory.db'),'utf8'),'core memory sentinel');await assert.rejects(lstat(join(root,'memory/a2a.db')),{code:'ENOENT'});
});
test('agent refuses data-only snapshots; shared engine captures requesting turn without deadlock',async()=>{
 const root=await mkdtemp(join(tmpdir(),'augment-agent-backup-'));
 for(const folder of ['app','config','identity','skills/custom/example','workspace'])await mkdir(join(root,folder),{recursive:true});
 await writeFile(join(root,'app/cli.ts'),'synthetic runnable entry');await writeFile(join(root,'identity/augment.md'),'# Augment');await writeFile(join(root,'identity/soul.md'),'Name: FixtureAgent');await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=3\n');
 const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace'),toolRoot:new URL('../../tools',import.meta.url).pathname,mods:new ModRegistry(new URL('../../mods',import.meta.url).pathname,join(root,'config'))});
 assert.match(tools.specs().find(v=>v.name==='backup')!.description,/back yourself up/);
 await cp(new URL('../../skills/backup-use',import.meta.url),join(root,'skills/backup-use'),{recursive:true});const loaded=await tools.execute('load-skill',{name:'backup-use'});assert.equal(loaded.ok,true,loaded.error);
 const partial=await tools.execute('backup',{});assert.equal(partial.ok,false);assert.match(partial.error!,/code and data in the same Augment installation/);
 await writeFile(join(root,'workspace/owner'),'retained');await symlink('owner',join(root,'workspace/link'));
 const {recovery}=await import('../../app/backup.ts');const result=await recovery(root,'backup',undefined,true);assert.equal(result.ok,true);assert.match(result.path!,/FixtureAgent-\d{8}-\d{4}$/);
 await assert.rejects(recovery(root,'backup',undefined,true),{message:'Backup is already in progress or too new. Wait 60 seconds and try again.'});
 const shell=tools.access().shell(`test ! -e '${result.path}/config/augment.toml'`,tools.cwd);const hidden=spawnSync(shell.executable,shell.args,{env:shell.env,encoding:'utf8'});assert.equal(hidden.status,0,hidden.stderr);
 const stage=await mkdtemp(join(tmpdir(),'augment-backup-preserve-'));const {preserveInstallation}=await import('../../app/installation-state.ts');await preserveInstallation(root,stage);const saved=join(stage,'backup',result.path!.split('/').at(-1)!);assert.equal(await readlink(join(saved,'workspace/link')),'owner');assert.deepEqual(await readFile(join(saved,'.augment-backup-manifest.json')),await readFile(join(result.path!,'.augment-backup-manifest.json')));
});
