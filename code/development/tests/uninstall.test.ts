import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, lstat, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installHarness, uninstallHarness, registerOwnedService, UNINSTALL_CONFIRMATION } from '../../app/uninstall.ts';

const exists = (p:string) => lstat(p).then(()=>true,()=>false);
test('installer/uninstaller isolated ownership boundaries', async t => {
  const priorHome=process.env.HOME, priorData=process.env.AUGMENT_DATA_DIR, priorConfig=process.env.XDG_CONFIG_HOME;
  const base=await mkdtemp(join(tmpdir(),'augment-uninstall-'));
  delete process.env.AUGMENT_DATA_DIR;delete process.env.XDG_CONFIG_HOME;
  async function fixture(name:string) {
    const home=join(base,name),root=join(home,'augment');
    process.env.HOME=home;
    await mkdir(join(root,'app'),{recursive:true});await mkdir(join(root,'config'));
    await writeFile(join(root,'app/cli.ts'),'// fixture');
    await writeFile(join(home,'.bashrc'),'# keep my shell\n');
    return {home,root};
  }
  try {
    assert.equal(UNINSTALL_CONFIRMATION,'Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)');
    await t.test('fresh install, idempotent rerun and safe deletion, unrelated symlink target survives',async()=>{
      const {home,root}=await fixture('fresh');
      const outside=join(home,'unrelated');await mkdir(outside);await writeFile(join(outside,'keep'),'keep');
      await symlink(outside,join(root,'link'));
      await installHarness(root);await installHarness(root);
      assert.equal((await readFile(join(home,'.bashrc'),'utf8')).match(/>>> Augment PATH/g)?.length,1);
      assert.equal(await exists(join(root,'config/augment.toml')),false,'installation never initializes setup/config');
      await uninstallHarness(root,()=>{throw Error('No services should be touched');});
      assert.equal(await exists(root),false);assert.equal(await exists(join(home,'.local/bin/augment')),false);
      assert.equal(await readFile(join(home,'.bashrc'),'utf8'),'# keep my shell\n');
      assert.equal(await readFile(join(outside,'keep'),'utf8'),'keep');
    });
    await t.test('existing foreign launcher refuses installation without changes',async()=>{
      const {home,root}=await fixture('foreign-launcher');await mkdir(join(home,'.local/bin'),{recursive:true});
      await writeFile(join(home,'.local/bin/augment'),'foreign');
      await assert.rejects(installHarness(root),/not owned/);
      assert.equal(await readFile(join(home,'.local/bin/augment'),'utf8'),'foreign');
      assert.equal(await exists(join(root,'.augment-installation.json')),false);
    });
    await t.test('changed launcher or profile refuses deletion',async()=>{
      const {home,root}=await fixture('changed');await installHarness(root);
      const launcher=join(home,'.local/bin/augment'), original=await readFile(launcher,'utf8');
      await writeFile(launcher,'foreign');await assert.rejects(uninstallHarness(root),/Launcher changed/);
      assert.equal(await exists(root),true);await writeFile(launcher,original);
      await writeFile(join(home,'.bashrc'),'# >>> Augment PATH >>>\nforeign');
      await assert.rejects(uninstallHarness(root),/PATH block changed/);assert.equal(await exists(root),true);
    });
    await t.test('source, home, symlink and unregistered roots cannot authorize deletion',async()=>{
      const {home,root}=await fixture('roots');await assert.rejects(uninstallHarness(root));
      await installHarness(root);await mkdir(join(root,'development'));
      await assert.rejects(uninstallHarness(root),/source tree/);await rm(join(root,'development'),{recursive:true});
      const alias=join(home,'alias');await symlink(root,alias);await assert.rejects(uninstallHarness(alias),/symlink/);
      await assert.rejects(installHarness(home));assert.equal(await exists(root),true);
    });
    await t.test('registered service requires exact hash/fragment and verified stop; no foreign unit touched',async()=>{
      const {home,root}=await fixture('service');await installHarness(root);
      const path=join(home,'.config/systemd/user/augment.service');await mkdir(join(home,'.config/systemd/user'),{recursive:true});
      await writeFile(path,'owned unit');await registerOwnedService(root,path,'owned unit');
      const calls:string[][]=[];
      const foreign=(args:string[])=>{calls.push(args);return 'FragmentPath=/foreign\nTransient=no\n';};
      await assert.rejects(uninstallHarness(root,foreign),/Foreign/);
      assert.equal(calls.some(a=>a[0]==='disable'),false);assert.equal(await exists(root),true);
      await writeFile(path,'changed');await assert.rejects(uninstallHarness(root,foreign),/registration changed/);
      await writeFile(path,'owned unit');calls.length=0;
      await uninstallHarness(root,args=>{
        calls.push(args);
        if(args.includes('--property=FragmentPath'))return `FragmentPath=${path}\nTransient=no\n`;
        if(args.includes('--property=ActiveState'))return 'ActiveState=inactive\nUnitFileState=disabled\n';
        return '';
      });
      assert.equal(await exists(path),false);assert.equal(await exists(root),false);
      assert.equal(calls.filter(a=>a[0]==='disable').length,1);
      assert.deepEqual(calls.at(-1),['daemon-reload']);
    });
  } finally {
    for(const [key,value] of Object.entries({HOME:priorHome,AUGMENT_DATA_DIR:priorData,XDG_CONFIG_HOME:priorConfig}))if(value===undefined)delete process.env[key];else process.env[key]=value;
    await rm(base,{recursive:true,force:true});
  }
});
