#!/usr/bin/env python3
"""Real isolated package/bootstrap lifecycle. No guests, real homes or host services."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import shlex
import subprocess
import sys
import tarfile
import threading
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from prepare import prepare
from test_distribution import terminal_run

PROMPT = 'Are you sure you want to uninstall Augment? This is operation is irreversable and will delete everything. (y/N)'


def exercise(archive, work, repair, pinned_payload=None):
    work.mkdir(parents=True, exist_ok=False)
    home = work / 'home'; home.mkdir()
    (home / '.bashrc').write_text('# owner shell settings\n')
    destination = home / '.augment'
    server = ThreadingHTTPServer(('127.0.0.1', 0), lambda *a, **k: None)
    port = server.server_address[1]
    payload = pinned_payload or work / 'payload'
    info = json.loads((payload / 'payload.json').read_text()) if pinned_payload else prepare(archive, payload, f'http://127.0.0.1:{port}')
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == info['sha256']
    spec = importlib.util.spec_from_file_location('payload_server', payload / 'serve.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    server.RequestHandlerClass = module.Handler; server.root = payload
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    env = {**os.environ, 'HOME': str(home), 'XDG_CONFIG_HOME': str(home / '.config')}
    env.pop('AUGMENT_DATA_DIR', None)
    if pinned_payload:
        # Exercise the exact final rendered bytes without contacting its LAN target.
        origin = urlsplit(info['origin'])
        assert origin.scheme == 'http' and origin.port and origin.hostname
        real_curl = shutil.which('curl'); assert real_curl
        seam = work / 'curl-route'; seam.mkdir()
        route = f'{origin.hostname}:{origin.port}:127.0.0.1:{port}'
        curl = seam / 'curl'
        curl.write_text('#!/bin/sh\nexec ' + shlex.quote(real_curl) + ' --noproxy ' + shlex.quote(origin.hostname + ',127.0.0.1') + ' --connect-to ' + shlex.quote(route) + ' "$@"\n')
        curl.chmod(0o755)
        env['PATH'] = str(seam) + os.pathsep + env['PATH']
    logs = []

    def run(argv, input='', code=0, timeout=600):
        p = subprocess.run(argv, input=input, env=env, cwd=home, text=True, capture_output=True, timeout=timeout)
        logs.append({'argv': [str(x) for x in argv], 'code': p.returncode, 'stdout': p.stdout, 'stderr': p.stderr})
        (work / 'commands.json').write_text(json.dumps(logs, indent=2))
        assert p.returncode == code, p.stdout + p.stderr
        return p

    try:
        # Download the actual served script rather than run a local source shortcut.
        script = home / 'bootstrap.sh'
        run(['curl', '--fail', '--silent', '--show-error', '-o', str(script), f'http://127.0.0.1:{port}/bootstrap.sh'])
        assert script.read_bytes() == (payload / 'bootstrap.sh').read_bytes()
        for i, answer in enumerate((b'n\n', b'no\n', b'wrong\n', b'\x04')):
            cancel_home = work / f'cancel-home-{i}'; cancel_home.mkdir()
            c, o = terminal_run(script, cancel_home / '.augment', cancel_home, env | {'HOME': str(cancel_home)}, install_answer=answer)
            (work / f'cancel-{i}.log').write_text(o)
            assert c == 0 and 'Installation cancelled.' in o, o
            assert o.count('Would you like to install the Augment? (Y/n)') == 1
            assert not (cancel_home / '.augment').exists() and not (cancel_home / '.local').exists()
        code, output = terminal_run(script, destination, home, env)
        (work / 'bootstrap.log').write_text(output)
        assert code == 0, output
        assert output.count('Would you like to install the Augment? (Y/n)') == 1
        assert '\x1b[38;2;22;156;172mAugment Linux Installer\x1b[0m' in output
        assert 'Installing The Augment harness . . . Done.' in output
        assert '\x1b[38;2;22;156;172mThe Augment is now installed. Open a new terminal then run "augment config" to set up the Augment\'s features.\x1b[0m' in output
        for frame in ('harness .    ', 'harness . .  ', 'harness . . .'):
            assert frame in output
        assert 'added ' not in output and 'Installing private Node' not in output
        private_node = (destination / 'app/node-runtime/bin/node').exists()
        assert 'Sign in' not in output and 'Run Augment as a service?' not in output and 'Starting terminal chat' not in output
        with tarfile.open(archive) as tar:
            manifest = json.load(tar.extractfile('manifest.json'))
        for item in manifest:
            path = destination / item['path']
            assert hashlib.sha256(path.read_bytes()).hexdigest() == item['sha256'], item['path']
        launcher = home / '.local/bin/augment'
        assert launcher.is_file()
        # Exercise the real registered launcher before any model configuration.
        for args in ([], ['chat'], ['chat', '--prompt', 'hello']):
            result = run([str(launcher), *args])
            assert 'No model provider configured.' in result.stdout and 'augment config' in result.stdout
            assert 'Web UI' not in result.stdout + result.stderr and 'ChatGPT' not in result.stdout + result.stderr
        node = str(destination / 'app/node-runtime/bin/node') if private_node else shutil.which('node', path=env.get('PATH'))
        env['AUGMENT_TEST_PRODUCT'] = str(destination)
        run([node, '--test', str(HERE.parent / 'tests/startup.test.ts')], timeout=120)
        env.pop('AUGMENT_TEST_PRODUCT')
        config = destination / 'config/augment.toml'; stock = config.read_bytes(); config.unlink()
        result = run([str(launcher), '--help'])
        assert 'augment uninstall' in result.stdout and not config.exists()
        config.write_bytes(stock)
        result = run(['bash', '-ic', 'command -v augment; augment --help'])
        assert str(launcher) in result.stdout
        if repair:
            repair_home = work / 'repair-home'; repair_home.mkdir()
            extracted = work / 'extracted'; extracted.mkdir()
            with tarfile.open(archive) as tar:
                tar.extractall(extracted, filter='data')
            source = extracted / 'augment'
            shutil.rmtree(source / 'app/node_modules/smol-toml')
            repair_env = {**env, 'HOME': str(repair_home), 'XDG_CONFIG_HOME': str(repair_home / '.config')}
            # Actual standalone extracted installer, genuine npm ci, still one question.
            c, o = terminal_run(source / 'app/install.sh', repair_home / '.augment', repair_home, repair_env)
            (work / 'dependency-repair.log').write_text(o)
            assert c == 0, o
            assert o.count('Would you like to install the Augment? (Y/n)') == 1
            assert 'Installing The Augment harness . . . Done.' in o
            assert 'added ' not in o
            assert (repair_home / '.augment/app/node_modules/smol-toml/package.json').is_file()
            p = subprocess.run([str(repair_home / '.local/bin/augment'), 'uninstall'], input='yes\n', text=True, capture_output=True, env=repair_env)
            assert p.returncode == 0 and not (repair_home / '.augment').exists(), p.stderr
        # Refusal occurs before any network or overwrite.
        code, output = terminal_run(script, destination, home, env)
        assert code != 0 and 'Destination already exists' in output
        assert config.read_bytes() == stock
        for answer in ['', '\n', 'n\n', 'no\n', 'not-yes\n']:
            result = run([str(launcher), 'uninstall'], input=answer)
            assert result.stdout.count(PROMPT) == 1 and 'Uninstall cancelled.' in result.stdout
            assert destination.is_dir() and launcher.is_file()
        result = run([str(launcher), 'uninstall', '--prompt', 'yes'], code=1)
        assert PROMPT not in result.stdout
        outside = home / 'unrelated'; outside.mkdir(); (outside / 'keep').write_text('keep')
        (destination / 'outside-link').symlink_to(outside, target_is_directory=True)
        env['AUGMENT_DATA_DIR'] = str(outside)  # Environment overrides are not deletion authority.
        result = run([str(launcher), 'uninstall'], input='yes\n')
        assert result.stdout.count(PROMPT) == 1
        assert not destination.exists() and not launcher.exists()
        assert (outside / 'keep').read_text() == 'keep'
        assert (home / '.bashrc').read_text() == '# owner shell settings\n'
        assert (home / '.cache/augment-bootstrap').is_dir()
        assert list((home / '.cache/augment-bootstrap').iterdir()) == []
        summary = {'status': 'passed', 'manifest_files_verified': len(manifest), 'archive_sha256': info['sha256'], 'bootstrap_sha256': hashlib.sha256(script.read_bytes()).hexdigest(), 'exact_pinned_payload': bool(pinned_payload), 'missing_dependency_npm_ci': repair, 'private_node_download': private_node, 'unconfigured_launcher_and_startup_regressions': True, 'scope': 'isolated local home; pinned LAN target curl-routed to loopback when supplied; offline provider fixture/tripwires only; no host manager or WebUI runtime tests'}
        (work / 'result.json').write_text(json.dumps(summary, indent=2) + '\n')
        print(json.dumps(summary))
    finally:
        server.shutdown(); server.server_close(); thread.join()


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--archive', type=Path, required=True)
    p.add_argument('--work', type=Path, required=True)
    p.add_argument('--repair-dependencies', action='store_true')
    p.add_argument('--payload', type=Path, help='Exercise exact rendered payload, routing its LAN archive request to loopback (no remote access)')
    args = p.parse_args()
    exercise(args.archive.resolve(), args.work.resolve(), args.repair_dependencies, args.payload.resolve() if args.payload else None)
