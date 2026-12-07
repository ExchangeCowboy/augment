"""Selection/discovery contracts; no product/provider calls."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

CODE = Path(__file__).resolve().parents[2]
RUNNER = CODE / 'development/run-tests.py'

class Discovery(unittest.TestCase):
    def inventory(self):
        result = subprocess.run([sys.executable, str(RUNNER), '--list', '--json'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_complete_unique_inventory_and_no_test_imports(self):
        rows = self.inventory()
        paths = [row['path'] for row in rows]
        expected = {str(p.relative_to(CODE)) for p in (CODE/'development').rglob('*')
                    if p.name.endswith(('.test.ts', '_test.py')) or p.name.startswith(('test_', 'exercise_')) and p.suffix == '.py'}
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
