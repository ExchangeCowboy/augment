#!/usr/bin/env python3
"""Exercise exact pinned fresh/update payload offline and installed build identity."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import threading
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal


def exercise(payload, old_payload, node, work, contract, build=1, old_title="Augment v1 Alpha · Build 1"):
    work.mkdir(parents=True, exist_ok=False)
    route = work / 'route'
    route.mkdir()
    curl = shutil.which('curl')
    assert curl
    servers, checks = [], []
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()

    def env(home):
        value = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(home / '.config'),
                     XDG_RUNTIME_DIR=str(home / 'run'), PATH=f'{route}:{node.parent}:' + os.environ['PATH'], TERM='xterm-256color')
        for key in ('AUGMENT_DATA_DIR', 'AUGMENT_CODEX_BIN', 'AUGMENT_BACKGROUND_TASK_ID',
                    'AUGMENT_INSTALL_WORK', 'AUGMENT_PREPARE_ONLY', 'AUGMENT_BOOTSTRAP_WORKER', 'AUGMENT_TEST_PRODUCT'):
            value.pop(key, None)
        return value

    def serve(directory, home):
        info = json.loads((directory / 'payload.json').read_text())
        assert digest(directory / info['archive']) == info['sha256']
        spec = importlib.util.spec_from_file_location('structured_payload_server', directory / 'serve.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        server = ThreadingHTTPServer(('127.0.0.1', 0), module.Handler)
        server.root = directory
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        servers.append((server, thread))
        origin = urlsplit(info['origin'])
        pin = f'{origin.hostname}:{origin.port}:127.0.0.1:{server.server_port}'
        wrapper = route / 'curl'
        wrapper.write_text('#!/bin/sh\nexec ' + shlex.quote(curl) + ' --noproxy "*" --connect-to ' + shlex.quote(pin) + ' "$@"\n')
        wrapper.chmod(0o700)
        script = home / 'bootstrap.sh'
        subprocess.run([str(wrapper), '-fsS', '-o', str(script), info['origin'] + '/bootstrap.sh'], env=env(home), check=True)
        assert script.read_bytes() == (directory / 'bootstrap.sh').read_bytes()
        return script

    def install(home, directory, update=False):
        script = serve(directory, home)
        terminal = Terminal(['bash', script], env(home))
        terminal.expect('Would you like to ' + ('update' if update else 'install') + ' the Augment? (Y/n)')
        terminal.send('\n')
        if update:
            terminal.expect('The Augment is now updated.', 600)
        else:
            terminal.expect('Our first step is to configure the Augment to use an LLM.', 600)
            terminal.send(b'\x03')
        output = terminal.finish(0 if update else 1)
        (work / (home.name + ('-update' if update else '-install') + '.log')).write_text(output)
        assert output.count('Would you like to ') == 1

    def verify(home, case=None):
        case = case or home.name
        root = home / '.augment'
        manifest = json.loads((root / '.augment-shipped.json').read_text())
        for item in manifest:
            if item['policy'] != 'create-only':
                assert digest(root / item['path']) == item['sha256'], item['path']
        result = subprocess.run([str(node), '--test', str(contract)], env=env(home) | {'AUGMENT_TEST_PRODUCT': str(root), 'AUGMENT_EXPECT_BUILD':str(build) if build else '', **({'AUGMENT_EXPECT_TITLE':'Augment v1 · Build unknown (unstamped runtime)'} if not build else {})}, capture_output=True, text=True, timeout=120)
        (work / (case + '-contract.tap')).write_text(result.stdout + result.stderr)
        assert result.returncode == 0, result.stdout + result.stderr
        checks.append({'case': case, 'installedVersionContract': 'PASS', 'manifestEntries': len(manifest)})

    try:
        fresh = work / 'fresh'
        fresh.mkdir()
        (fresh / 'run').mkdir()
        install(fresh, payload)
        verify(fresh)
        old = work / 'update'
        old.mkdir()
        (old / 'run').mkdir()
        install(old, old_payload)
        root = old / '.augment'
        original = root / 'app/providers/protocol.ts'
        assert original.is_file()
        legacy = subprocess.run([str(node), str(root / 'app/cli.ts'), '--version'], env=env(old), capture_output=True, text=True)
        assert legacy.returncode == 0 and legacy.stdout.startswith(old_title+'\n'), legacy.stdout + legacy.stderr
        stamp=lambda path: path.read_bytes() if path.exists() else None
        baseline_identity = stamp(root / 'app/build-info.json')
        kept = {'identity/owner.txt': 'Synthetic owner identity sentinel\n',
                'workspace/owner.txt': 'Synthetic owner workspace sentinel\n',
                'config/custom-owner.txt': 'Synthetic private settings sentinel\n'}
        protected = {'config/augment.toml': (root / 'config/augment.toml').read_bytes(),
                     'identity/soul.md': (root / 'identity/soul.md').read_bytes()}
        for path, text in kept.items():
            target = root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
            protected[path] = text.encode()
        before_protocol = digest(original)
        install(old, payload, True)
        assert digest(original) == before_protocol  # Preserve structured-arguments baseline.
        for path, content in protected.items():
            assert (root / path).read_bytes() == content, path
        verify(old)
        identity = stamp(root / 'app/build-info.json')
        assert identity != baseline_identity
        assert identity == stamp(fresh / '.augment/app/build-info.json')
        install(old, payload, True)
        assert stamp(root / 'app/build-info.json') == identity
        for path, content in protected.items():
            assert (root / path).read_bytes() == content, path
        verify(old, 'repeat-update')
        result = {'status': 'PASS', 'checks': checks, 'protectedPaths': list(protected),
                  'archive': json.loads((payload / 'payload.json').read_text()),
                  'bootstrapSha256': digest(payload / 'bootstrap.sh'),
                  'oldArchive': json.loads((old_payload / 'payload.json').read_text()),
                  'scope': 'Exact pinned bootstrap/archive downloaded over loopback; real sized PTY fresh and native update; installed exact version output/startup render/provider+auth traps/actual owner chat command; repeated update has the same identity. No model/auth/guest/LAN/service-manager calls.'}
        (work / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result))
    finally:
        for server, thread in servers:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('payload', 'old-payload', 'node', 'work', 'contract'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument("--build", type=int, default=1)
    parser.add_argument("--old-title", default="Augment v1 Alpha · Build 1")
    args = parser.parse_args()
    exercise(args.payload.resolve(), args.old_payload.resolve(), args.node.resolve(), args.work.resolve(), args.contract.resolve(), args.build, args.old_title)
