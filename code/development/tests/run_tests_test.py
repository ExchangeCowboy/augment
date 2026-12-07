"""Selection/discovery contracts; no product/provider calls."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
from contextlib import redirect_stdout
import io
import os
import signal
import tempfile
import time

CODE = Path(__file__).resolve().parents[2]
RUNNER = CODE / 'development/run-tests.py'

class Discovery(unittest.TestCase):
    def inventory(self):
        result = subprocess.run([sys.executable, str(RUNNER), '--inventory', '--json'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_complete_unique_inventory_and_no_test_imports(self):
        rows = self.inventory()
        paths = [row['path'] for row in rows]
        expected = {str(p.relative_to(CODE)) for p in (CODE/'development').rglob('*')
                    if p.name.endswith(('.test.ts', '_test.py')) or p.name.startswith(('test_', 'exercise_')) and p.suffix == '.py'}
        expected |= set(json.loads((CODE/'development/test-probes.json').read_text()))
        self.assertEqual(set(paths), expected)
        self.assertEqual(len(paths), len(set(paths)))
        for p in (CODE/'development/tests').glob('*.test.ts'):
            self.assertNotRegex(p.read_text(), r'(?:import|export)[^\n]*\.test\.ts', str(p))
        self.assertEqual(next(row for row in rows if row['path'].endswith('backup_engine_test.py'))['group'], 'slow')
        self.assertNotIn('backup_engine_test.py', (CODE/'development/tests/backup-restore.test.ts').read_text())

    def test_execution_propagates_failure_and_bounds_owned_children(self):
        spec = importlib.util.spec_from_file_location('augment_test_runner', RUNNER)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.assertEqual(module.run([sys.executable, '-c', 'raise SystemExit(7)'], 2), 7)
        self.assertEqual(module.run([sys.executable, '-c', 'import time; time.sleep(10)'], .1), 124)

    def test_full_list_matches_ordinary_execution_membership(self):
        result = subprocess.run([sys.executable, str(RUNNER), '--list', '--json', '--group', 'full'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)
        self.assertTrue(all(row['kind']=='suite' for row in rows))
        self.assertEqual({r['path'] for r in rows}, {r['path'] for r in self.inventory() if r['kind'] == 'suite'})

    def test_wholly_unexecuted_selection_is_not_verified(self):
        spec = importlib.util.spec_from_file_location('augment_test_runner_skip', RUNNER)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        output = io.StringIO()
        with patch.object(sys, 'argv', [str(RUNNER), '--select', 'branding']), patch.object(module.shutil, 'which', return_value=None), redirect_stdout(output):
            code = module.main()
        self.assertEqual(code, 3)
        self.assertIn('executed=0 skipped=1 failed=0', output.getvalue())
        self.assertIn('NOT VERIFIED', output.getvalue())

    def test_timeout_kills_stubborn_grandchild_after_leader_exits(self):
        spec = importlib.util.spec_from_file_location('augment_test_runner_tree', RUNNER)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as work:
            pidfile = Path(work)/'grandchild.pid'
            program = "import signal,os,time,pathlib;signal.signal(signal.SIGTERM,signal.SIG_IGN);pathlib.Path("+repr(str(pidfile))+").write_text(str(os.getpid()));time.sleep(30)"
            leader = 'import subprocess,sys,time;subprocess.Popen([sys.executable,"-c",'+repr(program)+']);time.sleep(30)'
            pid = None
            try:
                self.assertEqual(module.run([sys.executable, '-c', leader], 1), 124)
                pid = int(pidfile.read_text())
                end = time.monotonic()+1
                while Path(f'/proc/{pid}/stat').exists() and time.monotonic()<end:
                    if Path(f'/proc/{pid}/stat').read_text().split(') ',1)[1].split()[0] == 'Z':break
                    time.sleep(.01)
                state = Path(f'/proc/{pid}/stat')
                self.assertTrue(not state.exists() or state.read_text().split(') ',1)[1].split()[0] == 'Z', 'stubborn fixture grandchild survived')
            finally:
                if pid is None and pidfile.exists():pid=int(pidfile.read_text())
                if pid is not None:
                    try:os.kill(pid,signal.SIGKILL)
                    except ProcessLookupError:pass

    def test_interrupt_preserves_status_and_stops_its_owned_child(self):
        with tempfile.TemporaryDirectory() as work:
            ready=Path(work)/'child.pid'
            child_program='import os,pathlib,time;pathlib.Path('+repr(str(ready))+').write_text(str(os.getpid()));time.sleep(30)'
            launcher='import importlib.util,sys;s=importlib.util.spec_from_file_location("runner",'+repr(str(RUNNER))+');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);sys.exit(m.run([sys.executable,"-c",'+repr(child_program)+'],10))'
            runner=subprocess.Popen([sys.executable,'-c',launcher],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
            pid=None
            try:
                end=time.monotonic()+3
                while not ready.exists() and time.monotonic()<end:time.sleep(.01)
                self.assertTrue(ready.exists());pid=int(ready.read_text())
                runner.send_signal(signal.SIGINT);stdout,stderr=runner.communicate(timeout=5)
                self.assertEqual(runner.returncode,130,stdout+stderr)
                self.assertFalse(Path(f'/proc/{pid}').exists(),'interrupted runner left its owned child alive')
            finally:
                if runner.poll() is None:runner.kill();runner.wait()
                if pid is not None:
                    try:os.kill(pid,signal.SIGKILL)
                    except ProcessLookupError:pass
                if runner.stdout:runner.stdout.close()
                if runner.stderr:runner.stderr.close()

    def test_helpers_are_accounted_but_never_double_executed(self):
        rows=self.inventory();by_name={row['name']:row for row in rows}
        self.assertEqual(by_name['linux-inplace-fixture']['kind'],'owned-helper')
        self.assertIn('development/tests/linux-installer.test.ts',by_name['linux-inplace-fixture']['owners'])
        self.assertEqual(by_name['diagnostics-installed-probe']['kind'],'tool')
        result=subprocess.run([sys.executable,str(RUNNER),'--select','linux-inplace-fixture'],capture_output=True,text=True)
        self.assertEqual(result.returncode,2);self.assertIn('named owner',result.stderr)
        expected={str(p.relative_to(CODE)) for p in (CODE/'development/tests').iterdir() if p.suffix in ('.ts','.py')}
        self.assertTrue(expected.issubset({row['path'] for row in rows}))

    def test_timeout_override_must_be_finite_and_positive(self):
        for value in ('nan','inf','0','-1'):
            result=subprocess.run([sys.executable,str(RUNNER),'--timeout',value,'--list'],capture_output=True,text=True)
            self.assertEqual(result.returncode,2,value)

    def test_python_packaging_lane_uses_the_same_inventory(self):
        result = subprocess.run([sys.executable, str(RUNNER), '--list', '--json', '--group', 'package', '--language', 'python'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        rows = json.loads(result.stdout)
        self.assertTrue(rows)
        self.assertTrue(all(row['path'].endswith('.py') and row['group'] == 'package' for row in rows))

    def test_quick_is_proportional_and_unknown_selection_fails(self):
        rows = self.inventory()
        self.assertTrue(any(row['group'] == 'quick' for row in rows))
        self.assertTrue(any(row['group'] == 'package' and row['path'].endswith('.py') for row in rows))
        result = subprocess.run([sys.executable, str(RUNNER), '--select', 'does-not-exist', '--list'], capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Unknown selection', result.stderr)

if __name__ == '__main__':
    unittest.main()
