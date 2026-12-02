#!/usr/bin/env python3
"""Scoped lifecycle regressions, actual child shutdown, injected manager only."""
import importlib.util
import json
import os
from pathlib import Path
import pty
import select
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(os.environ.get('AUGMENT_TEST_PRODUCT', str(Path(__file__).resolve().parents[2]))) / 'app'))
import update_processes as u


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR'))
        self.home = Path(self.tmp.name)
        self.root = self.home / '.augment'; self.root.mkdir()
        (self.home / '.cache/augment-bootstrap').mkdir(parents=True)
        (self.home / 'run').mkdir()
        self.env = patch.dict(os.environ, HOME=str(self.home), XDG_CONFIG_HOME=str(self.home / '.config'), XDG_RUNTIME_DIR=str(self.home / 'run'))
        self.env.start()
        self.owner = {'services': []}
        self.children = []

    def tearDown(self):
        for child in self.children:
            if child.poll() is None: child.terminate()
            child.wait(timeout=5)
        self.env.stop(); self.tmp.cleanup()

    def child(self, cooperative=True, ignore=False):
        script = '''import os,sys,time,signal,json
from pathlib import Path
root=Path(sys.argv[1]);os.chdir(root)
stop=False
def close(*args):
 global stop
 stop=True
signal.signal(signal.SIGTERM, signal.SIG_IGN if sys.argv[3]=='1' else close)
if sys.argv[2]=='1':
 d=root.parent/'.cache/augment-bootstrap/consumers';d.mkdir(exist_ok=True)
 start=Path('/proc/self/stat').read_text().split(') ')[1].split()[19]
 (d/(str(os.getpid())+'.json')).write_text(json.dumps(dict(root=str(root),pid=os.getpid(),start=start)))
print('ready',flush=True)
while not stop:time.sleep(.01)
(root/'flushed').write_text('durable completed conversation')
'''
        child = subprocess.Popen([sys.executable, '-c', script, str(self.root), str(int(cooperative)), str(int(ignore))], stdout=subprocess.PIPE, text=True)
        self.children.append(child); self.assertEqual(child.stdout.readline().strip(), 'ready')
        return child

    def navigation_shell(self, opened_file=False):
        """Real interactive shell on its own PTY; close via exit, never a signal."""
        directory = self.root / 'config'; directory.mkdir(exist_ok=True)
        master, slave = pty.openpty()
        shell = subprocess.Popen(['/bin/bash', '--noprofile', '--norc', '-i'],
                                 stdin=slave, stdout=slave, stderr=slave,
                                 cwd=directory, env={**os.environ, 'PS1': ''}, start_new_session=True)
        os.close(slave)
        command = 'exec 9>owner-data.txt; ' if opened_file else ''
        os.write(master, (command + "printf 'SHELL_READY\\n'\n").encode())
        output = b''; deadline = time.monotonic() + 5
        while b'SHELL_READY\r\n' not in output and time.monotonic() < deadline:
            if select.select([master], [], [], .1)[0]: output += os.read(master, 4096)
        self.assertIn(b'SHELL_READY\r\n', output)
        def close_shell():
            os.write(master, b'exit\n')
            self.assertEqual(shell.wait(timeout=5), 0)
            os.close(master)
        self.addCleanup(close_shell)
        return shell

    def test_navigation_shell_cwd_is_not_consumer_and_is_never_signalled(self):
        shell = self.navigation_shell()
        identity = u.start_time(Path('/proc') / str(shell.pid))
        self.assertNotIn(shell.pid, u.consumers(self.root))
        lifecycle = u.Lifecycle(self.root, self.owner)
        with patch.object(u.signal, 'pidfd_send_signal', side_effect=AssertionError('Must not signal navigation shell')):
            lifecycle.stop(); lifecycle.quiescent(); lifecycle.restore()
        self.assertIsNone(shell.poll())
        self.assertEqual(u.start_time(Path('/proc') / str(shell.pid)), identity)
        self.assertEqual(os.readlink(Path('/proc') / str(shell.pid) / 'cwd'), str(self.root / 'config'))

    def test_interactive_shell_with_target_file_is_refused_without_signal(self):
        shell = self.navigation_shell(opened_file=True)
        self.assertIn(shell.pid, u.consumers(self.root))
        lifecycle = u.Lifecycle(self.root, self.owner)
        with patch.object(u.signal, 'pidfd_send_signal', side_effect=AssertionError('Must not signal shell')):
            with self.assertRaisesRegex(ValueError, 'shell.*open'):
                lifecycle.stop()
        lifecycle.restore(); self.assertIsNone(shell.poll())

    def test_editor_open_readonly_target_still_blocks(self):
        target = self.root / 'owner.md'; target.write_text('owner content')
        script = 'import sys,time; f=open(sys.argv[1]); print("ready",flush=True); time.sleep(30)'
        child = subprocess.Popen([sys.executable, '-c', script, str(target)], stdout=subprocess.PIPE, text=True)
        self.children.append(child); self.assertEqual(child.stdout.readline().strip(), 'ready')
        self.assertIn(child.pid, u.consumers(self.root))
        with patch.object(u.signal, 'pidfd_send_signal', side_effect=AssertionError('Must not signal editor')):
            with self.assertRaisesRegex(ValueError, 'Cannot gracefully close target consumer'):
                u.Lifecycle(self.root, self.owner).stop()
        self.assertIsNone(child.poll()); self.assertEqual(target.read_text(), 'owner content')

    def test_unknown_cwd_only_process_still_blocks(self):
        script = 'import os,time; os.chdir(' + repr(str(self.root)) + '); print("ready",flush=True); time.sleep(30)'
        child = subprocess.Popen([sys.executable, '-c', script], stdout=subprocess.PIPE, text=True)
        self.children.append(child); self.assertEqual(child.stdout.readline().strip(), 'ready')
        found = u.consumers(self.root)
        self.assertIn(child.pid, found)
        self.assertEqual(found[child.pid]['reasons'], ['working directory'])
        with patch.object(u.signal, 'pidfd_send_signal', side_effect=AssertionError('Unknown runtime must not be signalled')):
            with self.assertRaisesRegex(ValueError, 'older/unknown'):
                u.Lifecycle(self.root, self.owner).stop()
        self.assertIsNone(child.poll())

    def test_shell_command_in_target_is_not_navigation(self):
        child = subprocess.Popen(['/bin/bash', '-c', 'printf "ready\\n"; read -r done'],
                                 cwd=self.root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.assertEqual(child.stdout.readline().strip(), 'ready')
        def close_shell():
            child.stdin.write('done\n'); child.stdin.flush()
            self.assertEqual(child.wait(timeout=5), 0)
            child.stdin.close(); child.stdout.close()
        self.addCleanup(close_shell)
        self.assertIn(child.pid, u.consumers(self.root))
        with patch.object(u.signal, 'pidfd_send_signal', side_effect=AssertionError('Must not signal shell')):
            with self.assertRaisesRegex(ValueError, 'shell.*active'):
                u.Lifecycle(self.root, self.owner).stop()
        self.assertIsNone(child.poll())

    def test_actual_child_is_drained_and_unrelated_process_untouched(self):
        navigation = self.navigation_shell()
        child = self.child()
        other = subprocess.Popen(['sleep', '30']); self.children.append(other)
        lifecycle = u.Lifecycle(self.root, self.owner)
        lifecycle.stop(); lifecycle.restore()
        self.assertEqual(child.wait(timeout=3), 0)
        self.assertEqual((self.root / 'flushed').read_text(), 'durable completed conversation')
        self.assertIsNone(other.poll())
        self.assertIsNone(navigation.poll())
        self.assertFalse(lifecycle.admission.exists())

    def test_unknown_consumer_is_not_signalled(self):
        child = self.child(False)
        lifecycle = u.Lifecycle(self.root, self.owner)
        with self.assertRaisesRegex(ValueError, 'older/unknown'):
            lifecycle.stop()
        lifecycle.restore(); self.assertIsNone(child.poll())

    def test_timeout_never_force_kills(self):
        child = self.child(True, True)
        lifecycle = u.Lifecycle(self.root, self.owner)
        with patch.object(u, 'WAIT_SECONDS', .1):
            with self.assertRaisesRegex(ValueError, 'timed out'): lifecycle.stop()
        lifecycle.restore(); self.assertIsNone(child.poll())
        child.send_signal(signal.SIGINT); child.wait(timeout=3)

    def test_new_launch_blocks_exchange(self):
        lifecycle = u.Lifecycle(self.root, self.owner); lifecycle.stop()
        self.child(False)
        with self.assertRaisesRegex(ValueError, 'new target consumer'): lifecycle.quiescent()
        lifecycle.restore()

    def service(self, active=True):
        path = self.home / '.config/systemd/user/augment.service'; path.parent.mkdir(parents=True)
        path.write_text('[Service]\nExecStart='+str(self.root / 'app/cli.ts')+' daemon\n')
        self.owner['services'] = [dict(path=str(path), sha256=u.hashlib.sha256(path.read_bytes()).hexdigest())]
        state = dict(FragmentPath=str(path), Transient='no', ActiveState='active' if active else 'inactive', ExecStart=str(self.root / 'app/cli.ts')+' daemon', ControlGroup='/injected/augment.service')
        calls=[]
        def manager(*args):
            calls.append(args)
            if args[0]=='stop':
                override=self.home/'run/systemd/user/augment.service.d/90-augment-update.conf'
                self.assertIn('SendSIGKILL=no',override.read_text());self.assertIn('KillMode=process',override.read_text())
                state['ActiveState']='inactive'
            if args[0]=='start':state['ActiveState']='active'
            return state.copy() | dict(SendSIGKILL='no',TimeoutStopUSec='infinity',KillMode='process')
        return state,calls,manager

    def test_running_service_restored_on_handled_failure(self):
        state,calls,manager=self.service()
        with patch.object(u,'manager',side_effect=manager):
            lifecycle=u.Lifecycle(self.root,self.owner)
            try:
                lifecycle.stop();raise OSError('preparation failed')
            except OSError:pass
            finally:lifecycle.restore()
        self.assertEqual(state['ActiveState'],'active')
        self.assertEqual(sum(c[0]=='stop' for c in calls),1)
        self.assertEqual(sum(c[0]=='start' for c in calls),1)
        self.assertFalse(list((self.home/'run').rglob('90-augment-update.conf')))

    def test_stopped_service_stays_stopped(self):
        state,calls,manager=self.service(False)
        with patch.object(u,'manager',side_effect=manager):
            lifecycle=u.Lifecycle(self.root,self.owner);lifecycle.stop();lifecycle.restore()
        self.assertEqual(state['ActiveState'],'inactive')
        self.assertTrue(all(c[0]=='show' for c in calls))

    def test_unsafe_effective_kill_policy_never_stops_service(self):
        state,calls,manager=self.service()
        def unsafe(*args):
            result=manager(*args);result['SendSIGKILL']='yes';return result
        with patch.object(u,'manager',side_effect=unsafe):
            lifecycle=u.Lifecycle(self.root,self.owner)
            with self.assertRaisesRegex(ValueError,'no-force-kill'):lifecycle.stop()
            lifecycle.restore()
        self.assertEqual(state['ActiveState'],'active')
        self.assertFalse(any(c[0] in ('start','stop') for c in calls))

    def test_service_timeout_retains_safe_override_and_reports_not_restored(self):
        state,calls,manager=self.service()
        def stuck(*args):
            result=manager(*args)
            if args[0]=='stop':state['ActiveState']='deactivating'
            result['ActiveState']=state['ActiveState'];return result
        with patch.object(u,'manager',side_effect=stuck),patch.object(u,'WAIT_SECONDS',.1):
            lifecycle=u.Lifecycle(self.root,self.owner)
            with self.assertRaisesRegex(ValueError,'timed out'):lifecycle.stop()
            with self.assertRaisesRegex(ValueError,'still draining'):lifecycle.restore()
        self.assertTrue(list((self.home/'run').rglob('90-augment-update.conf')))
        self.assertFalse(any(c[0]=='start' for c in calls))

    def test_journaled_service_recovery_is_idempotent_after_start_readback_failure(self):
        state, calls, manager = self.service(False)
        lifecycle = u.Lifecycle(self.root, self.owner)
        override = self.home / 'run/systemd/user/augment.service.d/90-augment-update.conf'
        override.parent.mkdir(parents=True)
        override.write_text('[Service]\nKillMode=process\nSendSIGKILL=no\nTimeoutStopSec=infinity\n')
        lifecycle.running = ['augment.service']; lifecycle.overrides = [('augment.service', override)]
        failed = False
        def interrupted_readback(*args):
            nonlocal failed
            result = manager(*args)
            if args[0] == 'start' and not failed:
                failed = True
                raise OSError('lost start reply')
            return result
        with patch.object(u, 'manager', side_effect=interrupted_readback):
            with self.assertRaises(OSError): lifecycle.recover()
            self.assertEqual(state['ActiveState'], 'active')
            lifecycle.recover(); lifecycle.recover()
        self.assertEqual(sum(c[0] == 'start' for c in calls), 1)
        self.assertFalse(override.exists())

    def test_journaled_recovery_retains_foreign_override_and_live_admission(self):
        state, calls, manager = self.service(False)
        lifecycle = u.Lifecycle(self.root, self.owner)
        override = self.home / 'run/systemd/user/augment.service.d/90-augment-update.conf'
        override.parent.mkdir(parents=True); override.write_text('foreign owner edit')
        lifecycle.running = ['augment.service']; lifecycle.overrides = [('augment.service', override)]
        with patch.object(u, 'manager', side_effect=manager):
            with self.assertRaisesRegex(ValueError, 'override changed'): lifecycle.recover()
            self.assertEqual(override.read_text(), 'foreign owner edit')
            lifecycle.admission.write_text(json.dumps(dict(root=str(self.root), pid=os.getpid(), start=u.start_time(Path('/proc/self')))))
            with self.assertRaisesRegex(ValueError, 'still running'): lifecycle.recover()
            self.assertTrue(lifecycle.admission.exists())
        self.assertFalse(any(c[0] in ('start', 'stop') for c in calls))

    def test_override_publication_race_retains_foreign_bytes_without_stop(self):
        state, calls, manager = self.service()
        lifecycle = u.Lifecycle(self.root, self.owner)
        def race(source, target, **kwargs):
            target.write_text('foreign race winner')
            raise FileExistsError('override raced')
        with patch.object(u, 'manager', side_effect=manager), patch.object(u.os, 'link', side_effect=race):
            with self.assertRaises(FileExistsError): lifecycle.stop()
            with self.assertRaisesRegex(ValueError, 'override changed'): lifecycle.restore()
        override = self.home / 'run/systemd/user/augment.service.d/90-augment-update.conf'
        self.assertEqual(override.read_text(), 'foreign race winner')
        self.assertEqual(state['ActiveState'], 'active')
        self.assertFalse(any(c[0] in ('start', 'stop') for c in calls))

    def test_wrong_execstart_is_refused_before_stop(self):
        state,calls,manager=self.service();state['ExecStart']='/other/install/app/cli.ts daemon'
        with patch.object(u,'manager',side_effect=manager):
            lifecycle=u.Lifecycle(self.root,self.owner)
            with self.assertRaisesRegex(ValueError,'executable ownership'):lifecycle.stop()
            lifecycle.restore()
        self.assertTrue(all(c[0]=='show' for c in calls))


if __name__=='__main__':unittest.main(verbosity=2)
