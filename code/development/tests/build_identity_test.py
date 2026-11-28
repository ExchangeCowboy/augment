"""Focused allocation tests in disposable synthetic repositories; no real reservations."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('build_identity', Path(__file__).parents[1] / 'build_identity.py')
bi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bi)


class BuildIdentityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='augment-build-')
        self.root = Path(self.temp.name)
        self.ledger = self.root / 'ledger.json'
        for name in (*bi.TOP, *bi.PACKAGING, 'app/version-policy.json'):
            p = self.root / 'code' / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text('synthetic\n')
        (self.root / 'code/app/version-policy.json').write_text('{"marketingVersion":"v1","stage":"Alpha"}')
        for folder in bi.FOLDERS:
            (self.root / 'code' / folder).mkdir(exist_ok=True)
        for name in ('LICENSE', 'NOTICE', 'RELEASE_NOTES.md'):
            (self.root / name).write_text('synthetic\n')
        self.git('init', '-q')
        self.git('config', 'user.name', 'Synthetic Builder')
        self.git('config', 'user.email', 'builder@example.invalid')
        self.commit()

    def tearDown(self):
        self.temp.cleanup()

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, stderr=subprocess.DEVNULL, text=True).strip()

    def commit(self):
        self.git('add', 'code', 'LICENSE', 'NOTICE', 'RELEASE_NOTES.md')
        self.git('commit', '-qm', 'Synthetic input revision')

    def test_repeat_reservation_and_packaging_identity_do_not_allocate(self):
        one = bi.reserve(self.root, self.ledger, 1)
        before = self.ledger.read_bytes()
        self.assertEqual(bi.reserve(self.root, self.ledger, 1), one)
        self.assertEqual(bi.identity(self.root, self.ledger, 1), one)
        self.assertEqual(self.ledger.read_bytes(), before)
        self.assertEqual(self.git('rev-parse', one['sourceCommit']), one['sourceCommit'])
        with self.assertRaisesRegex(ValueError, 'Same code payload'):
            bi.reserve(self.root, self.ledger, 2)

    def test_changed_payload_cannot_reuse_build_or_skip_number(self):
        bi.reserve(self.root, self.ledger, 1)
        (self.root / 'code/app/version-policy.json').write_text('{"marketingVersion":"v2","stage":"Alpha"}')
        self.commit()
        for number in (1, 3):
            with self.assertRaisesRegex(ValueError, 'next unused'):
                bi.reserve(self.root, self.ledger, number)
        with self.assertRaisesRegex(ValueError, 'source inputs changed'):
            bi.identity(self.root, self.ledger, 1)
        two = bi.reserve(self.root, self.ledger, 2)
        self.assertEqual(two['build'], 2)
        self.assertEqual(two['marketingVersion'], 'v2')

    def test_uncommitted_and_untracked_inputs_refused(self):
        (self.root / 'code/app/new.ts').write_text('synthetic new code\n')
        with self.assertRaises(subprocess.CalledProcessError):
            bi.reserve(self.root, self.ledger, 1)
        self.assertFalse(self.ledger.exists())
        (self.root / 'code/app/new.ts').unlink()
        (self.root / 'code/install.sh').write_text('changed\n')
        with self.assertRaisesRegex(ValueError, 'Commit source inputs'):
            bi.reserve(self.root, self.ledger, 1)

    def test_deleted_committed_runtime_refused(self):
        (self.root / 'code/tools/owned.ts').write_text('synthetic\n')
        self.commit()
        (self.root / 'code/tools/owned.ts').unlink()
        with self.assertRaisesRegex(ValueError, 'absent from workspace'):
            bi.reserve(self.root, self.ledger, 1)

    def test_initial_branding_history_does_not_reallocate_or_resurrect(self):
        original = bi.reserve(self.root, self.ledger, 1)
        policy = self.root / 'code/app/version-policy.json'
        policy.write_text('{"marketingVersion":"v1","stage":""}')
        self.commit()
        current = dict(original, stage='', sourceCommit=self.git('rev-parse', 'HEAD'),
                       sourceInputsSha256=bi.inputs(self.root)[1])
        self.ledger.write_text(json.dumps({'schema':1, 'builds':[current],
                                          'supersededInitialBranding':original}))
        self.assertEqual(bi.identity(self.root, self.ledger, 1), current)
        self.assertEqual(bi.reserve(self.root, self.ledger, 1), current)
        policy.write_text('{"marketingVersion":"v1","stage":"Alpha"}')
        self.commit()
        with self.assertRaisesRegex(ValueError, 'Superseded initial branding'):
            bi.reserve(self.root, self.ledger, 2)
        policy.write_text('{"marketingVersion":"v2","stage":""}')
        self.commit()
        with self.assertRaisesRegex(ValueError, 'next unused'):
            bi.reserve(self.root, self.ledger, 1)
        self.assertEqual(bi.reserve(self.root, self.ledger, 2)['build'], 2)
        self.assertEqual(bi.read_ledger(self.ledger)['supersededInitialBranding'], original)

    def test_malformed_ledger_refused(self):
        one = bi.reserve(self.root, self.ledger, 1)
        self.ledger.write_text(json.dumps({'schema':1,'builds':[one, one]}))
        with self.assertRaisesRegex(ValueError, 'unique increasing'):
            bi.identity(self.root, self.ledger, 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
