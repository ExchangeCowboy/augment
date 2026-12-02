"""Focused installer UI regressions; actual package lifecycle lives in exercise_installer.py."""
import os
from pathlib import Path
import signal
import tempfile
import unittest

from test_distribution import terminal_run

HERE = Path(__file__).resolve().parent
UI = HERE.parents[1] / 'app/install-ui.sh'


class InstallerUXTests(unittest.TestCase):
    def test_bootstrap_embeds_exact_native_ui(self):
        self.assertIn(UI.read_text(), (HERE / 'bootstrap.sh').read_text())

    def test_pty_success_cancellation_error_and_signal(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
            home = Path(tmp)
            launcher = home / '.local/bin/augment'
            launcher.parent.mkdir(parents=True)
            launcher.write_text('#!/bin/sh\n[ "$1" = config ] && [ -t 0 ] && [ -t 1 ] || exit 91\necho CONFIG_TTY_HANDOFF\n')
            launcher.chmod(0o700)
            worker = home / 'worker.sh'
            script = home / 'install.sh'
            # UI-only fixture: prerequisites have their own isolated tests; never
            # let this presentation harness invoke the host package manager.
            script.write_text(f'#!/bin/bash\nset -euo pipefail\nlinux_missing_packages() {{ linux_packages=(); }}\nlinux_install_prerequisites() {{ :; }}\nsource "{UI}"\ninstaller_ui bash "{worker}"\n')
            worker.write_text('echo ROUTINE_NOISE\nsleep 1\n')
            c, o = terminal_run(script, home / '.augment', home)
            self.assertEqual(c, 0, o)
            self.assertEqual(o.count('Would you like to install the Augment? (Y/n)'), 1)
            self.assertIn('\x1b[38;2;22;156;172mAugment Linux Installer\x1b[0m', o)
            self.assertIn('Installing The Augment harness . . . Done.\r\n', o)
            self.assertIn('\x1b[38;2;22;156;172mThe Augment is now installed.\x1b[0m', o)
            self.assertNotIn('ROUTINE_NOISE', o)
            self.assertIn('CONFIG_TTY_HANDOFF', o)
            for frame in ('harness .    ', 'harness . .  ', 'harness . . .'):
                self.assertIn(frame, o)
            for answer in (b'n\n', b'NO\n', b'other\n', b'\x04'):
                c, o = terminal_run(script, home / '.augment', home, install_answer=answer)
                self.assertEqual(c, 0, o)
                self.assertIn('Installation cancelled.', o)
                self.assertNotIn('Installing The', o)
            worker.write_text('echo "Missing dependency: install curl then retry" >&2\nsleep 1\nexit 7\n')
            c, o = terminal_run(script, home / '.augment', home)
            self.assertEqual(c, 7, o)
            self.assertIn('Missing dependency: install curl then retry', o)
            self.assertNotIn('Done.', o)
            worker.write_text('echo $$ > "$HOME/worker.pid"\nsleep 60\n')
            for sig, expected in ((signal.SIGTERM, 143), (signal.SIGINT, 130), (signal.SIGHUP, 129)):
                c, o = terminal_run(script, home / '.augment', home, signal_on_progress=sig)
                self.assertEqual(c, expected, o)
                self.assertIn('Installation interrupted.', o)
                self.assertNotIn('Done.', o)
                # Nothing may animate after the cancellation/error line.
                self.assertNotIn('Installing The', o.split('Installation interrupted.')[-1])
                if (home / 'worker.pid').exists():
                    pid = int((home / 'worker.pid').read_text())
                    with self.assertRaises(ProcessLookupError):
                        os.kill(pid, 0)
                    (home / 'worker.pid').unlink()
            worker.write_text('trap "" TERM\necho $$ > "$HOME/worker.pid"\nwhile :; do sleep 1; done\n')
            c, o = terminal_run(script, home / '.augment', home, signal_on_progress=signal.SIGTERM)
            self.assertEqual(c, 143, o)
            self.assertIn('Installation interrupted.', o)
            with self.assertRaises(ProcessLookupError):
                os.kill(int((home / 'worker.pid').read_text()), 0)


if __name__ == '__main__':
    unittest.main(verbosity=2)
