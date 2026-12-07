"""Real loopback transport and owned-PTY cleanup unit checks, not installer acceptance."""
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from migration_harness import MigrationHarness
from exercise_config import Terminal

HERE=Path(__file__).resolve().parent
class Harness(unittest.TestCase):
    def test_exact_loopback_download_and_isolated_environment(self):
        if not shutil.which('curl'):self.skipTest('capability: curl missing')
        with tempfile.TemporaryDirectory() as work:
            root=Path(work);payload=root/'payload';payload.mkdir();home=root/'home';home.mkdir()
            shutil.copy2(HERE/'serve.py',payload/'serve.py')
            (payload/'payload.json').write_text(json.dumps({'origin':'http://fixture.invalid:9007','archive':'transport-only.tar.gz'}))
            body=b'# Transport fixture only, never an expected installer archive.\n';(payload/'bootstrap.sh').write_bytes(body)
            harness=MigrationHarness(payload,Path(sys.executable),root)
            try:
                harness.serve(payload);self.assertEqual(harness.download(home).read_bytes(),body)
                self.assertEqual(harness.env(home)['HOME'],str(home));self.assertNotIn('AUGMENT_DATA_DIR',harness.env(home))
            finally:harness.close()
            self.assertFalse(harness.servers)

    def test_terminal_close_reaps_owned_fixture_after_failed_expectation(self):
        self.assertTrue(hasattr(Terminal,'close'),'owned PTY requires failure-safe cleanup')
        terminal=Terminal([sys.executable,'-c','import time;print("READY",flush=True);time.sleep(30)'],dict(__import__('os').environ))
        try:
            terminal.expect('READY');self.assertRaises(AssertionError,terminal.expect,'NEVER',.01)
        finally:terminal.close()
        self.assertIsNotNone(terminal.p.poll());self.assertTrue(terminal.closed)

if __name__=='__main__':unittest.main()
