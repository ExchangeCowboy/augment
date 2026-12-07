"""Offline distribution boundary tests; never runs native package/auth setup."""
import hashlib
import http.client
import os
from pathlib import Path
import pty
import select
import socket
import struct
import fcntl
import subprocess
import tempfile
import time
import unittest

HERE = Path(__file__).resolve().parent
ARCHIVE_NAME = 'augment-linux-0.12.0-alpha-917763f2e4be6285.tar.gz'
BASE = 'http://downloads.example.test:9007'


def terminal_run(script, destination, home, env=None, answer=None, install_answer=b"\n", signal_on_progress=None):
    master, slave = pty.openpty()
    fcntl.ioctl(slave, 0x5414, struct.pack('HHHH', 32, 120, 0, 0))
    p = subprocess.Popen(['bash', str(script)], stdin=slave, stdout=slave, stderr=slave,
                         env={**os.environ, 'HOME': str(home), **(env or {})}, start_new_session=True)
    os.close(slave)
    output = b''
    sent = False
    deadline = time.monotonic() + 600
    while time.monotonic() < deadline:
        if select.select([master], [], [], .1)[0]:
            try:
                chunk = os.read(master, 65536)
            except OSError:
                break
            if not chunk:
                break
            output += chunk
            if b'Would you like to install the Augment? (Y/n)' in output and not sent:
                os.write(master, install_answer)
                sent = True
            if signal_on_progress and b'harness . .  ' in output:
                p.send_signal(signal_on_progress)
                signal_on_progress = None
            if answer and answer[0].encode() in output:
                os.write(master, (answer[1] + '\n').encode())
                answer = None
        if p.poll() is not None:
            # Drain the remaining PTY bytes on the next iteration.
            if not select.select([master], [], [], .1)[0]:
                break
    try:
        code = p.wait(timeout=2)
    except subprocess.TimeoutExpired:
        p.kill(); p.wait()
        raise AssertionError('PTY timed out: ' + output.decode(errors='replace'))
    finally:
        os.close(master)
    return code, output.decode(errors='replace')


class BootstrapTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR'))
        self.home = Path(self.temp.name)
        self.bin = self.home / 'bin'
        self.bin.mkdir()
        self.curl_log = self.home / 'curl.log'
        curl = self.bin / 'curl'
        curl.write_text('#!/bin/bash\nprintf called >> "$HOME/curl.log"\nwhile (($#)); do if [[ $1 == --output ]]; then shift; printf corrupt > "$1"; exit 0; fi; shift; done\nexit 99\n')
        curl.chmod(0o700)
        self.env = {'PATH': str(self.bin) + ':' + os.environ['PATH']}

    def tearDown(self):
        self.temp.cleanup()

    @unittest.skipUnless(os.environ.get('AUGMENT_TEST_RELEASE'),
                         'Real-archive acceptance requires AUGMENT_TEST_RELEASE=/absolute/path/to/accepted/release.tar.gz')
    def test_pinned_accepted_archive_extracts_atomically_ignoring_outer_manifest(self):
        script = (HERE / 'bootstrap.sh').read_text()
        helper = script.split('python3 - "$work/release.tar.gz" "$extract_destination" <<\'PY\'\n', 1)[1].split('\nPY\n', 1)[0]
        archive = Path(os.environ['AUGMENT_TEST_RELEASE']).expanduser().resolve()
        self.assertTrue(archive.is_file(), f'AUGMENT_TEST_RELEASE must name an existing accepted archive: {archive}')
        helper = helper.replace('@ARCHIVE_SHA256@', hashlib.sha256(archive.read_bytes()).hexdigest())
        destination = self.home / 'accepted'
        run = subprocess.run(['python3', '-', str(archive), str(destination)], input=helper,
                             text=True, capture_output=True, env={**os.environ, 'AUGMENT_INSTALL_WORK':str(self.home)})
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertTrue((destination / 'app/install.sh').is_file())
        self.assertFalse((self.home / 'manifest.json').exists())
        self.assertFalse(list(self.home.glob('.augment-stage-*')))
        sentinel = destination / 'sentinel'; sentinel.write_text('preserve')
        run = subprocess.run(['python3', '-', str(archive), str(destination)], input=helper,
                             text=True, capture_output=True)
        self.assertNotEqual(run.returncode, 0)
        self.assertEqual(sentinel.read_text(), 'preserve')

    def test_existing_directory_file_and_dangling_symlink_refused_before_network(self):
        self.assertTrue((HERE / 'bootstrap.sh').is_file(), 'downloadable bootstrap missing')
        for kind in ('directory', 'file', 'dangling'):
            dest = self.home / '.augment'
            if kind == 'directory': dest.mkdir()
            elif kind == 'file': dest.write_text('preserve')
            else: dest.symlink_to(self.home / 'absent')
            code, out = terminal_run(HERE / 'bootstrap.sh', dest, self.home, self.env)
            self.assertNotEqual(code, 0, out)
            self.assertIn('Unrecognized', out)
            self.assertFalse(self.curl_log.exists())
            self.assertTrue(os.path.lexists(dest))
            if dest.is_dir(): dest.rmdir()
            else: dest.unlink()

    def test_bad_checksum_never_extracts_or_installs_and_cleans_cache(self):
        self.assertTrue((HERE / 'bootstrap.sh').is_file(), 'downloadable bootstrap missing')
        dest = self.home / '.augment'
        code, out = terminal_run(HERE / 'bootstrap.sh', dest, self.home, self.env)
        self.assertNotEqual(code, 0, out)
        self.assertIn('checksum mismatch', out)
        self.assertFalse(dest.exists())
        self.assertTrue(self.curl_log.exists())
        self.assertEqual(list((self.home / '.cache/augment-bootstrap').iterdir()), [])


class ServiceTests(unittest.TestCase):
    def test_exact_allowlist_over_tcp(self):
        self.assertTrue((HERE / 'serve.py').is_file(), 'allowlisted service missing')
        with tempfile.TemporaryDirectory(dir=os.environ.get('TMPDIR')) as tmp:
            root = Path(tmp)
            (root / 'bootstrap.sh').write_bytes(b'bootstrap')
            (root / ARCHIVE_NAME).write_bytes(b'archive')
            (root / 'secret').write_bytes(b'never served')
            with socket.socket() as s:
                s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
            p = subprocess.Popen(['python3', str(HERE / 'serve.py'), '--root', tmp,
                                  '--bind', '127.0.0.1', '--port', str(port)], stderr=subprocess.PIPE)
            try:
                for _ in range(100):
                    try:
                        with socket.create_connection(('127.0.0.1', port), timeout=.1): break
                    except OSError: time.sleep(.02)
                for path, status, body in [('/bootstrap.sh', 200, b'bootstrap'),
                        ('/' + ARCHIVE_NAME, 200, b'archive'), ('/', 404, None),
                        ('/secret', 404, None), ('/../secret', 404, None),
                        ('/%2e%2e/secret', 404, None), ('/bootstrap.sh?x=1', 404, None),
                        ('//bootstrap.sh', 404, None), ('/app/install.sh', 404, None)]:
                    c = http.client.HTTPConnection('127.0.0.1', port)
                    c.request('GET', path); r = c.getresponse(); data = r.read()
                    self.assertEqual(r.status, status, path)
                    if body: self.assertEqual(data, body)
                    c.close()
                c = http.client.HTTPConnection('127.0.0.1', port)
                c.request('POST', '/bootstrap.sh'); self.assertEqual(c.getresponse().status, 405); c.close()
                c = http.client.HTTPConnection('127.0.0.1', port)
                c.request('HEAD', '/bootstrap.sh'); r = c.getresponse()
                self.assertEqual(r.status, 200); self.assertEqual(r.read(), b''); c.close()
            finally:
                p.terminate(); p.wait(); p.stderr.close()

    def test_native_hardened_unit(self):
        self.assertTrue((HERE / 'augment-download.service').is_file(), 'systemd unit missing')
        unit = (HERE / 'augment-download.service').read_text()
        for required in ('DynamicUser=yes', 'ProtectSystem=strict', 'ProtectHome=yes',
                         'NoNewPrivileges=yes', '--bind 127.0.0.1 --port 9007',
                         'WantedBy=multi-user.target'):
            self.assertIn(required, unit)


if __name__ == '__main__':
    unittest.main(verbosity=2)
