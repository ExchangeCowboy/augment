#!/usr/bin/env python3
"""Exact offline installer regression for an owner shell inside the target root.

Requires prebuilt old/new payload directories. Uses loopback downloads and an
isolated HOME; no service, credentials, model calls or shell signals.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal, ModelFixture


def main(payload, old_payload, node, work):
    work.mkdir(parents=True, exist_ok=False)
    home = work / 'home'; home.mkdir()
    (home / 'run').mkdir()
    route = work / 'route'; route.mkdir()
    real_curl = shutil.which('curl'); assert real_curl
    for name in ('systemctl', 'loginctl', 'systemd-analyze'):
        shutil.copy2(Path(__file__).with_name('injected_manager.py'), route / name)
        (route / name).chmod(0o700)
    env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(home / '.config'),
               XDG_RUNTIME_DIR=str(home / 'run'), PATH=str(route) + ':' + str(node.parent) + ':' + os.environ['PATH'],
               TERM='xterm-256color', AUGMENT_TEST_MANAGER_HOME=str(home),
               AUGMENT_TEST_REAL_ANALYZE=shutil.which('systemd-analyze'))
    for name in ('AUGMENT_DATA_DIR', 'AUGMENT_CODEX_BIN', 'AUGMENT_BACKGROUND_TASK_ID',
                 'AUGMENT_INSTALL_WORK', 'AUGMENT_PREPARE_ONLY', 'AUGMENT_BOOTSTRAP_WORKER'):
        env.pop(name, None)
    servers, checks, logs = [], [], []
    root = home / '.augment'
    shell = None
    def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
    def serve(directory):
        info = json.loads((directory / 'payload.json').read_text())
        assert digest(directory / info['archive']) == info['sha256']
        spec = importlib.util.spec_from_file_location('shell_payload_server', directory / 'serve.py')
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        server = ThreadingHTTPServer(('127.0.0.1', 0), module.Handler); server.root = directory
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        servers.append((server, thread))
        origin = urlsplit(info['origin'])
        mapping = f'{origin.hostname}:{origin.port}:127.0.0.1:{server.server_port}'
        curl = route / 'curl'
        curl.write_text('#!/bin/sh\nexec ' + shlex.quote(real_curl) + ' --noproxy ' + shlex.quote(origin.hostname + ',127.0.0.1') + ' --connect-to ' + shlex.quote(mapping) + ' "$@"\n')
        curl.chmod(0o700)
        script = home / 'bootstrap.sh'
        subprocess.run([str(curl), '--fail', '--silent', '--show-error', '-o', str(script), info['origin'] + '/bootstrap.sh'], env=env, check=True)
        assert script.read_bytes() == (directory / 'bootstrap.sh').read_bytes()
        return script
    def bootstrap(script, install=False, fail=False):
        # The updater itself inherits .augment/config, not just the idle shell.
        argv = ['bash', script] if install else ['bash', '-c', 'cd "$1"; exec bash "$2"', 'fixture-bootstrap', str(root / 'config'), str(script)]
        terminal = Terminal(argv, env)
        terminal.expect('Would you like to ' + ('install' if install else 'update') + ' the Augment? (Y/n)')
        terminal.send('\n')
        if install:
            terminal.expect('Please make a selection and hit <Enter>.', 180)
            terminal.send(b'\x03')
        else:
            terminal.expect('Installation/update stopped.' if fail else 'The Augment is now updated.', 180)
        output = terminal.finish(1 if install or fail else 0)
        logs.append(output); (work / 'installer-logs.json').write_text(json.dumps(logs, indent=2) + '\n')
        return output
    def start_time(pid): return (Path('/proc') / str(pid) / 'stat').read_text().split(') ', 1)[1].split()[19]
    def shell_command(command):
        shell.send(command + "; printf 'SHELL_ACK\\n'\n")
        shell.expect('SHELL_ACK\r\n')
    try:
        old_script = serve(old_payload)
        bootstrap(old_script, install=True)
        checks.append('exact previous payload fresh install and config cancellation; registered harness retained')
        old_runtime = digest(root / 'app/update_processes.py')
        script = serve(payload)
        shell = Terminal(['/bin/bash', '--noprofile', '--norc', '-i'], env)
        shell_command('cd ' + shlex.quote(str(root / 'config')))
        identity = start_time(shell.p.pid)
        parent = (Path('/proc') / str(shell.p.pid) / 'stat').read_text().split(') ', 1)[1].split()[1]
        shell_command('exec 9>shell-owner-data.txt')
        inode = root.stat().st_ino
        owner_config = (root / 'config/augment.toml').read_bytes()
        output = bootstrap(script, fail=True)
        assert 'shell has an open target file' in output, output
        assert 'Do not kill the shell or SSH session' in output, output
        assert root.stat().st_ino == inode and digest(root / 'app/update_processes.py') == old_runtime
        assert shell.p.poll() is None and start_time(shell.p.pid) == identity
        checks.append('exact downloaded update refuses shell holding writable target file; no exchange, shell PID/start unchanged')
        shell_command('exec 9>&-')
        output = bootstrap(script)
        assert 'older/unknown' not in output and 'Cannot gracefully close' not in output
        assert (root / 'config/augment.toml').read_bytes() == owner_config
        assert shell.p.poll() is None and start_time(shell.p.pid) == identity
        assert (Path('/proc') / str(shell.p.pid) / 'stat').read_text().split(') ', 1)[1].split()[1] == parent
        assert digest(root / 'app/update_processes.py') != old_runtime
        checks.append('exact downloaded previous-to-fixed update succeeds from target/config; real navigation shell remains alive with same PID/start/parent')
        shell_command('cd ' + shlex.quote(str(root / 'config')))
        bootstrap(script)
        assert shell.p.poll() is None and start_time(shell.p.pid) == identity
        checks.append('repeat update from target/config succeeds with same owner shell; no config/onboarding rerun')
        fixture = ModelFixture(); chat = None
        configfile = root / 'config/augment.toml'; original = configfile.read_bytes()
        try:
            configfile.write_text(original.decode().replace('[provider]', '[provider]\ntype = "openai-compatible"\nmodel = "offline-never-called"\nbase_url = "' + fixture.base + '"'))
            shell_command('cd ' + shlex.quote(str(root / 'config')))
            chat = Terminal([home / '.local/bin/augment'], env)
            chat.expect('/help for commands', 30)
            bootstrap(script)
            (work / 'native-chat-shutdown.log').write_text(chat.finish(0)); chat = None
            assert fixture.requests == [] and fixture.auth == []
            assert shell.p.poll() is None and start_time(shell.p.pid) == identity
            checks.append('actual installed idle Augment CLI drains through its native receipt while navigation shell survives; zero provider/auth requests')
        finally:
            if chat is not None:
                chat.send('/exit\n'); chat.p.wait(timeout=5)
                os.close(chat.master); os.close(chat.slave)
            configfile.write_bytes(original); fixture.close()
        # Exercise every focused lifecycle test against the exact installed module.
        test = Path(__file__).with_name('test_update_processes.py')
        driver = 'import importlib.util,sys,runpy; s=importlib.util.spec_from_file_location("update_processes",sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m);sys.modules["update_processes"]=m;sys.argv=[sys.argv[2]];runpy.run_path(sys.argv[0],run_name="__main__")'
        result = subprocess.run([sys.executable, '-c', driver, str(root / 'app/update_processes.py'), str(test)], env=env, capture_output=True, text=True, timeout=30)
        (work / 'installed-lifecycle.log').write_text(result.stdout + result.stderr)
        assert result.returncode == 0, result.stdout + result.stderr
        checks.append('focused real-process lifecycle tests pass using exact installed update_processes.py')
        shell_command('cd ' + shlex.quote(str(home)))
        shell.send('exit\n'); shell.finish(0); shell = None
        checks.append('fixture owner shell exits normally by explicit exit; never signalled')
        fresh_home = work / 'fresh-home'; fresh_home.mkdir(); (fresh_home / 'run').mkdir()
        fresh_env = env | {'HOME':str(fresh_home), 'XDG_CONFIG_HOME':str(fresh_home / '.config'),
                           'XDG_RUNTIME_DIR':str(fresh_home / 'run'), 'AUGMENT_TEST_MANAGER_HOME':str(fresh_home)}
        fresh = Terminal(['bash', script], fresh_env)
        fresh.expect('Would you like to install the Augment? (Y/n)'); fresh.send('\n')
        fresh.expect('Please make a selection and hit <Enter>.', 180); fresh.send(b'\x03')
        (work / 'fresh-installer.log').write_text(fresh.finish(1))
        assert digest(fresh_home / '.augment/app/update_processes.py') == digest(root / 'app/update_processes.py')
        assert (fresh_home / '.augment/.augment-installation.json').is_file()
        checks.append('exact new downloaded payload fresh install and config cancellation preserve registered harness and fixed scanner')
        result = {'status':'PASS', 'checks':checks, 'check_count':len(checks), 'payload':str(payload), 'old_payload':str(old_payload), 'home':str(home), 'installed_scanner_sha256':digest(root / 'app/update_processes.py')}
        (work / 'result.json').write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result, indent=2))
    finally:
        if shell is not None:
            # Do not use Terminal.finish's timeout-kill path on an owner shell.
            shell.send('exit\n')
            shell.p.wait(timeout=5)
            os.close(shell.master); os.close(shell.slave)
        for server, thread in servers:
            server.shutdown(); server.server_close(); thread.join()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ('payload', 'old-payload', 'node', 'work'):
        parser.add_argument('--' + flag, type=Path, required=True)
    args = parser.parse_args()
    main(args.payload.resolve(), args.old_payload.resolve(), args.node.resolve(), args.work.resolve())
