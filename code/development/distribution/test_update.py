#!/usr/bin/env python3
"""Transactional updater failure/signal tests; real filesystem exchange, no manager."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
PRODUCT = Path(os.environ.get('AUGMENT_TEST_PRODUCT', str(HERE.parents[1])))
spec = importlib.util.spec_from_file_location('update', PRODUCT / 'app/update.py')
assert spec and spec.loader
u = importlib.util.module_from_spec(spec)
spec.loader.exec_module(u)


class UpdateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='augment-update-test-', dir=os.environ.get('TMPDIR'))
        self.home = Path(self.tmp.name)
        (self.home / '.cache/augment-bootstrap').mkdir(parents=True)
        self.root = self.home / '.augment'
        self.root.mkdir()
        self.incoming = self.home / 'incoming'
        self.incoming.mkdir()
        for root in (self.root, self.incoming):
            (root / 'app').mkdir()
            (root / 'config').mkdir()
            (root / 'app/cli.ts').write_text('old' if root == self.root else 'new')
        self.launcher = self.home / '.local/bin/augment'
        self.launcher.parent.mkdir(parents=True)
        self.launcher.write_text('#!/bin/sh\nexit 0\n')
        self.launcher.chmod(0o700)
        (self.root / 'memory').mkdir()
        (self.root / 'memory/data.sqlite-wal').write_bytes(b'owner wal')
        (self.root / 'config/settings.toml').write_text('owner = true\n')
        info = self.root.stat()
        self.owner = dict(version=1, root=str(self.root), home=str(self.home), dev=info.st_dev, ino=info.st_ino, launcher=str(self.launcher), launcherText=self.launcher.read_text(), profiles=[], services=[])
        (self.root / u.MARKER).write_text(json.dumps(self.owner))
        (self.incoming / u.SHIPPED).write_text(json.dumps([dict(path='app/cli.ts', sha256=u.hashlib.sha256(b'new').hexdigest())]))
        self.env = patch.dict(os.environ, HOME=str(self.home))
        self.env.start()
        # Only dependency execution and process admission are seams here; packaged
        # PTY acceptance independently exercises both without these substitutions.
        self.quiet = patch.object(u, 'quiescent')
        self.quiet.start()
        self.lifecycle = patch.object(u, 'Lifecycle')
        self.lifecycle.start()
        self.run_patch = patch.object(u.subprocess, 'run')
        self.runner = self.run_patch.start()

    def tearDown(self):
        self.lifecycle.stop(); self.run_patch.stop(); self.quiet.stop(); self.env.stop(); self.tmp.cleanup()

    def unchanged(self):
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'old')
        self.assertEqual((self.root / 'memory/data.sqlite-wal').read_bytes(), b'owner wal')
        self.assertEqual(self.root.stat().st_ino, self.owner['ino'])
        self.assertFalse(list(self.home.glob('.augment-update-*')))
        u.ownership(self.root)

    def qualify_vault_retirement(self, with_inventory):
        old=Path(os.environ['AUGMENT_OLD_VAULT_PRODUCT']) if os.environ.get('AUGMENT_OLD_VAULT_PRODUCT') else self.home/'old-stock'
        if not old.exists():
            # An isolated legacy-layout fixture, never an owner installation.
            for mod in ('password-vault','password-vault-lite'):
                base=old/'mods'/mod;(base/'skills/vault-use').mkdir(parents=True)
                (base/'mod.toml').write_text('Id="'+mod+'"\n')
                (base/'skills/vault-use/SKILL.md').write_text('# Former stock guide\n')
        stock=[]
        for mod in ('password-vault','password-vault-lite'):
            shutil.copytree(old/'mods'/mod,self.root/'mods'/mod,dirs_exist_ok=True)
            for source in (old/'mods'/mod).rglob('*'):
                if source.is_file():stock.append(dict(path=source.relative_to(old).as_posix(),sha256=u.hashlib.sha256(source.read_bytes()).hexdigest()))
        if with_inventory:(self.root/u.SHIPPED).write_text(json.dumps(stock))
        guide='mods/password-vault-lite/skills/vault-use/SKILL.md'
        (self.root/guide).write_text('# Owner vault notes\n')
        custom=self.root/'mods/password-vault-lite/custom.txt';custom.write_text('owner neighbor')
        (self.root/'config/mods.toml').write_text('[mods]\npassword-vault-lite=false\npassword-vault=false\nclock=false\n')
        key=self.root/'data/password-vault/key';key.parent.mkdir(parents=True);key.write_bytes(b'synthetic preserved encrypted-store key')
        entries=json.loads((self.incoming/u.SHIPPED).read_text())
        for name in ('mods/vault/mod.toml','mods/vault/tools/vault/tool.json','app/remaining-mods-migration.json','app/retired_paths.py','config/mods.toml'):
            target=self.incoming/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(PRODUCT/name,target);entries.append(dict(path=name,sha256=u.hashlib.sha256(target.read_bytes()).hexdigest()))
        (self.incoming/u.SHIPPED).write_text(json.dumps(entries))
        choices=(self.root/'config/mods.toml').read_bytes()
        for _ in range(2):
            u.update(self.root,self.incoming)
            self.assertEqual((self.root/'config/mods.toml').read_bytes(),choices)
            self.assertEqual((self.root/(guide+'.pre-retirement')).read_text(),'# Owner vault notes\n')
            self.assertEqual(custom.read_text(),'owner neighbor')
            self.assertEqual(key.read_bytes(),b'synthetic preserved encrypted-store key')
            self.assertFalse((self.root/'mods/password-vault/mod.toml').exists())
            self.assertFalse((self.root/'mods/password-vault-lite/mod.toml').exists())
            self.assertTrue((self.root/'mods/vault/tools/vault/tool.json').exists())

    def test_vault_retirement_without_old_inventory(self):
        self.qualify_vault_retirement(False)

    def test_vault_retirement_with_old_inventory(self):
        self.qualify_vault_retirement(True)

    def test_absent_network_config_does_not_disable_login_on_update(self):
        path = 'config/webui.toml'
        content = b'require_password = false\n'
        (self.incoming / path).write_bytes(content)
        entries = json.loads((self.incoming / u.SHIPPED).read_text())
        entries.append(dict(path=path, sha256=u.hashlib.sha256(content).hexdigest()))
        (self.incoming / u.SHIPPED).write_text(json.dumps(entries))
        u.update(self.root, self.incoming)
        import tomllib
        self.assertTrue(tomllib.loads((self.root / path).read_text())['require_password'])

    def test_dependency_failure_retains_old_root(self):
        self.runner.side_effect = OSError('dependency failure')
        with self.assertRaises(OSError): u.update(self.root, self.incoming)
        self.unchanged()

    def test_running_service_restored_after_real_root_rollback(self):
        import update_processes as processes
        self.lifecycle.stop()
        unit=self.home/'.config/systemd/user/augment.service';unit.parent.mkdir(parents=True)
        unit.write_text('[Service]\nExecStart='+str(self.root/'app/cli.ts')+' daemon\n')
        self.owner['services']=[dict(path=str(unit),sha256=u.hashlib.sha256(unit.read_bytes()).hexdigest())]
        (self.root/u.MARKER).write_text(json.dumps(self.owner))
        runtime=self.home/'run';runtime.mkdir()
        state=dict(FragmentPath=str(unit),Transient='no',ActiveState='active',ExecStart=str(self.root/'app/cli.ts')+' daemon',ControlGroup='/fixture/augment.service')
        calls=[]
        def manager(*args):
            calls.append(args)
            if args[0]=='stop':state['ActiveState']='inactive'
            if args[0]=='start':
                self.assertEqual((self.root/'app/cli.ts').read_text(),'old')
                state['ActiveState']='active'
            return state.copy() | dict(SendSIGKILL='no',TimeoutStopUSec='infinity',KillMode='process')
        self.runner.side_effect=[None,None,OSError('readback failure')]
        with patch.dict(os.environ,XDG_RUNTIME_DIR=str(runtime),XDG_CONFIG_HOME=str(self.home/'.config')):
            with patch.object(processes,'manager',side_effect=manager):
                with self.assertRaises(OSError):u.update(self.root,self.incoming)
        self.unchanged()
        self.assertEqual(state['ActiveState'],'active')
        self.assertEqual(sum(c[0]=='start' for c in calls),1)
        self.assertFalse(list(runtime.rglob('90-augment-update.conf')))
        self.lifecycle.start()

    def test_journal_full_disk_still_restores_service_and_retry_cleans_record(self):
        import update_processes as processes
        self.lifecycle.stop()
        unit = self.home / '.config/systemd/user/augment.service'; unit.parent.mkdir(parents=True)
        unit.write_text('[Service]\nExecStart=' + str(self.root / 'app/cli.ts') + ' daemon\n')
        self.owner['services'] = [dict(path=str(unit), sha256=u.hashlib.sha256(unit.read_bytes()).hexdigest())]
        (self.root / u.MARKER).write_text(json.dumps(self.owner))
        runtime = self.home / 'run'; runtime.mkdir()
        state = dict(FragmentPath=str(unit), Transient='no', ActiveState='active', ExecStart=str(self.root / 'app/cli.ts') + ' daemon', ControlGroup='/fixture/augment.service')
        def manager(*args):
            if args[0] == 'stop': state['ActiveState'] = 'inactive'
            if args[0] == 'start': state['ActiveState'] = 'active'
            return state.copy() | dict(SendSIGKILL='no', TimeoutStopUSec='infinity', KillMode='process')
        real = u.atomic_record
        def full_disk(path, value):
            if value['phase'] in ('prepared', 'rolled-back'):
                raise OSError('synthetic full journal disk')
            real(path, value)
        with patch.dict(os.environ, XDG_RUNTIME_DIR=str(runtime), XDG_CONFIG_HOME=str(self.home / '.config')):
            with patch.object(processes, 'manager', side_effect=manager):
                with patch.object(u, 'atomic_record', side_effect=full_disk):
                    with self.assertRaisesRegex(OSError, 'full journal disk'): u.update(self.root, self.incoming)
                self.assertEqual(state['ActiveState'], 'active')
                self.assertEqual((self.root / 'app/cli.ts').read_text(), 'old')
                self.assertTrue(u.transaction_path(self.root).exists())
                u.recover(self.root)
                self.assertEqual(state['ActiveState'], 'active')
                self.unchanged()
        self.lifecycle.start()

    def test_exchange_failure_retains_old_root(self):
        with patch.object(u, 'exchange', side_effect=OSError('cutover failure')):
            with self.assertRaises(OSError): u.update(self.root, self.incoming)
        self.unchanged()

    def test_post_exchange_readback_failure_rolls_back(self):
        self.runner.side_effect = [None, None, OSError('readback failure')]
        with self.assertRaises(OSError): u.update(self.root, self.incoming)
        self.unchanged()

    def test_signal_at_exchange_rolls_back(self):
        real = u.exchange
        first = True
        def exchange(a, b):
            nonlocal first
            real(a, b)
            if first:
                first = False
                os.kill(os.getpid(), signal.SIGTERM)
        previous = signal.signal(signal.SIGTERM, u.interrupted)
        try:
            with patch.object(u, 'exchange', side_effect=exchange):
                with self.assertRaises(InterruptedError): u.update(self.root, self.incoming)
            self.unchanged()
        finally: signal.signal(signal.SIGTERM, previous)

    def test_rollback_failure_retains_both_copies(self):
        real = u.exchange
        calls = []
        def exchange(a, b):
            calls.append(1)
            if len(calls) > 1: raise OSError('rollback unavailable')
            real(a, b)
        self.runner.side_effect = [None, None, OSError('readback failure')]
        with patch.object(u, 'exchange', side_effect=exchange):
            with self.assertRaises(OSError): u.update(self.root, self.incoming)
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')
        backup, = self.home.glob('.augment-update-*/product')
        self.assertEqual((backup / 'app/cli.ts').read_text(), 'old')
        u.ownership(self.root)

    def crash_at_exchange(self):
        script = '''import os,sys,signal
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,sys.argv[1])
import update as u
real=u.exchange
def crash(a,b):
 real(a,b)
 os.kill(os.getpid(),signal.SIGKILL)
with patch.object(u,'Lifecycle'),patch.object(u,'quiescent'),patch.object(u.subprocess,'run'),patch.object(u,'exchange',side_effect=crash):
 u.update(Path(sys.argv[2]),Path(sys.argv[3]))
'''
        import subprocess
        child = subprocess.Popen([sys.executable, '-c', script, str(Path(u.__file__).parent), str(self.root), str(self.incoming)], env=os.environ.copy())
        self.assertEqual(child.wait(timeout=30), -signal.SIGKILL)
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')

    def test_hard_cutover_interruption_leaves_durable_recovery_record(self):
        self.crash_at_exchange()
        journal = self.home / '.cache/augment-bootstrap/transaction.json'
        self.assertTrue(journal.is_file(), 'hard death leaves two roots but no durable recovery record')
        record = json.loads(journal.read_text())
        self.assertEqual(record['phase'], 'prepared')
        self.assertEqual(record['original'], [self.owner['dev'], self.owner['ino']])
        self.assertEqual(record['candidate'], [self.root.stat().st_dev, self.root.stat().st_ino])

    def test_hard_interruption_retry_restores_original_inode_without_rebinding_paths(self):
        self.assertTrue(callable(getattr(u, 'recover', None)), 'no supported interrupted-update recovery')
        self.crash_at_exchange()
        u.recover(self.root)
        self.unchanged()
        self.assertEqual(self.launcher.read_text(), self.owner['launcherText'])
        u.recover(self.root)  # idempotent; nothing left to recover
        u.update(self.root, self.incoming)
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')
        u.ownership(self.root)

    def test_recovery_blocks_cooperative_launch_during_candidate_inspection(self):
        self.crash_at_exchange()
        real = u.fingerprint
        def inspect(root):
            import subprocess
            guard = Path(u.__file__).parent / 'update-lifecycle.ts'
            script = 'import {updateAdmission} from ' + json.dumps(guard.as_uri()) + ';updateAdmission(process.argv[1]);'
            child = subprocess.Popen(['node', '--input-type=module', '-e', script, str(root)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            stdout, stderr = child.communicate(timeout=30)
            self.assertNotEqual(child.returncode, 0, 'cooperative launch admitted during interrupted-candidate inspection')
            self.assertIn('maintenance/update is in progress', stderr)
            return real(root)
        with patch.object(u, 'fingerprint', side_effect=inspect): u.recover(self.root)
        self.assertFalse((self.home / '.cache/augment-bootstrap/updating.json').exists())
        self.unchanged()

    def test_recovery_preserves_newer_owner_edits_and_both_copies(self):
        self.assertTrue(callable(getattr(u, 'recover', None)), 'no supported interrupted-update recovery')
        self.crash_at_exchange()
        (self.root / 'memory/after-crash').write_text('new owner work')
        with self.assertRaisesRegex(ValueError, 'changed since'):
            u.recover(self.root)
        self.assertEqual((self.root / 'memory/after-crash').read_text(), 'new owner work')
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')
        backup, = self.home.glob('.augment-update-*/product')
        self.assertEqual((backup / 'app/cli.ts').read_text(), 'old')
        u.ownership(self.root)

    def test_interruption_before_exchange_recovers_and_retry_finishes(self):
        script = '''import os,sys,signal
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,sys.argv[1]);import update as u
def crash(*args,**kwargs): os.kill(os.getpid(),signal.SIGKILL)
with patch.object(u,'Lifecycle'),patch.object(u,'quiescent'),patch.object(u.subprocess,'run'),patch.object(u,'exchange',side_effect=crash):
 u.update(Path(sys.argv[2]),Path(sys.argv[3]))
'''
        import subprocess
        child = subprocess.Popen([sys.executable, '-c', script, str(Path(u.__file__).parent), str(self.root), str(self.incoming)], env=os.environ.copy())
        self.assertEqual(child.wait(timeout=30), -signal.SIGKILL)
        u.recover(self.root)
        self.unchanged()
        u.update(self.root, self.incoming)
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')

    def test_committed_interruption_keeps_candidate_even_after_owner_edit(self):
        self.crash_at_exchange()
        journal = u.transaction_path(self.root)
        record = json.loads(journal.read_text()); record['phase'] = 'committed'
        u.atomic_record(journal, record)
        (self.root / 'memory/after-commit').write_text('keep')
        u.recover(self.root)
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')
        self.assertEqual((self.root / 'memory/after-commit').read_text(), 'keep')
        self.assertFalse(list(self.home.glob('.augment-update-*')))
        self.assertFalse(journal.exists())
        u.ownership(self.root)

    def test_recovery_refuses_changed_work_inode_and_symlink_record(self):
        self.crash_at_exchange()
        journal = u.transaction_path(self.root)
        record = json.loads(journal.read_text())
        record['workIdentity'][1] += 1; u.atomic_record(journal, record)
        with self.assertRaisesRegex(ValueError, 'directory changed'): u.recover(self.root)
        journal.unlink(); outside = self.home / 'foreign-record'; outside.write_text('{}')
        journal.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, 'Unsafe update recovery record'): u.recover(self.root)
        self.assertEqual(outside.read_text(), '{}')
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')

    def test_shipped_symlink_refused_without_outside_write(self):
        outside = self.home / 'outside'
        outside.write_text('sentinel')
        (self.root / u.SHIPPED).symlink_to(outside)
        with self.assertRaises(ValueError): u.update(self.root, self.incoming)
        self.assertEqual(outside.read_text(), 'sentinel')
        self.unchanged()

    def test_success_and_repeat_keep_belongings_and_owned_inode(self):
        u.update(self.root, self.incoming)
        u.update(self.root, self.incoming)
        self.assertEqual((self.root / 'app/cli.ts').read_text(), 'new')
        self.assertEqual((self.root / 'memory/data.sqlite-wal').read_bytes(), b'owner wal')
        self.assertEqual((self.root / 'config/settings.toml').read_text(), 'owner = true\n')
        self.assertEqual(self.launcher.read_text(), self.owner['launcherText'])
        u.ownership(self.root)

    def test_defaults_create_only_and_obsolete_owned_code_removed(self):
        (self.root / 'app/obsolete.ts').write_text('obsolete')
        (self.root / u.SHIPPED).write_text(json.dumps([dict(path='app/obsolete.ts')]))
        entries = json.loads((self.incoming / u.SHIPPED).read_text())
        for name in ('config/settings.toml', 'config/new-default.toml'):
            (self.incoming / name).write_text('stock = true\n')
            entries.append(dict(path=name, sha256=u.hashlib.sha256(b'stock = true\n').hexdigest()))
        (self.incoming / u.SHIPPED).write_text(json.dumps(entries))
        u.update(self.root, self.incoming)
        self.assertFalse((self.root / 'app/obsolete.ts').exists())
        self.assertEqual((self.root / 'config/settings.toml').read_text(), 'owner = true\n')
        self.assertEqual((self.root / 'config/new-default.toml').read_text(), 'stock = true\n')

    def test_short_lived_writer_during_preparation_is_preserved_and_update_refused(self):
        def write_during_prepare(*args, **kwargs):
            (self.root / 'memory/new-owner-record').write_text('latest owner edit')
        self.runner.side_effect = write_during_prepare
        with self.assertRaisesRegex(ValueError, 'changed during update preparation'):
            u.update(self.root, self.incoming)
        self.unchanged()
        self.assertEqual((self.root / 'memory/new-owner-record').read_text(), 'latest owner edit')


if __name__ == '__main__': unittest.main(verbosity=2)
