#!/usr/bin/env python3
"""Transactional updater failure/signal tests; real filesystem exchange, no manager."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('update', HERE.parents[1] / 'app/update.py')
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
