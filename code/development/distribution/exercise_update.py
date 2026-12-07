#!/usr/bin/env python3
"""Exact downloaded bootstrap: legacy/current fresh installs, preservation, repeat,
refusal and uninstall. Offline; all system-manager access is guarded injection."""
import argparse
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import sqlite3
import subprocess
import sys
import tarfile
import threading
import time
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal, ModelFixture
from prepare import prepare


def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()


def main(payload, old_archive, work, node, recovery_only=False, recovery_boundary=None, selection="all"):
    if recovery_only or recovery_boundary:selection="recovery"
    recovery_only=selection=="recovery"
    work.mkdir(parents=True, exist_ok=False)
    checks = []
    logs = []
    servers = []
    consumer = None
    info = json.loads((payload / 'payload.json').read_text())
    archive = payload / info['archive']
    assert sha(archive) == info['sha256']
    legacy = work / 'legacy-payload'
    seam = work / 'route'; seam.mkdir()
    real_curl = shutil.which('curl')
    assert real_curl
    for name in ('systemctl', 'loginctl', 'systemd-analyze'):
        shutil.copy2(Path(__file__).with_name('injected_manager.py'), seam / name)
        (seam / name).chmod(0o700)
    homes = []
    fault = ''
    def serve(directory):
        spec = importlib.util.spec_from_file_location('payload_server', directory / 'serve.py')
        assert spec and spec.loader
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        server = ThreadingHTTPServer(('127.0.0.1', 0), module.Handler); server.root = directory
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        servers.append((server, thread))
        origin = urlsplit(info['origin'])
        route = f'{origin.hostname}:{origin.port}:127.0.0.1:{server.server_port}'
        curl = seam / 'curl'
        curl.write_text('#!/bin/sh\nexec ' + shlex.quote(real_curl) + ' --noproxy ' + shlex.quote(origin.hostname + ',127.0.0.1') + ' --connect-to ' + shlex.quote(route) + ' "$@"\n')
        curl.chmod(0o700)
    def environment(home):
        (home / 'run').mkdir(exist_ok=True)
        env = dict(os.environ, XDG_RUNTIME_DIR=str(home / 'run'), HOME=str(home), XDG_CONFIG_HOME=str(home / '.config'), PATH=str(seam) + ':' + str(node.parent) + ':' + os.environ['PATH'], TERM='xterm-256color', AUGMENT_TEST_MANAGER_HOME=str(home), AUGMENT_TEST_REAL_ANALYZE=shutil.which('systemd-analyze'))
        for name in ('AUGMENT_DATA_DIR', 'AUGMENT_CODEX_BIN', 'AUGMENT_BACKGROUND_TASK_ID', 'AUGMENT_INSTALL_WORK', 'AUGMENT_PREPARE_ONLY'):
            env.pop(name, None)
        env['AUGMENT_TEST_RECOVERY_FAULT'] = fault
        return env
    def download(home):
        script = home / 'bootstrap.sh'
        subprocess.run([str(seam / 'curl'), '--fail', '--silent', '--show-error', '-o', str(script), info['origin'] + '/bootstrap.sh'], check=True, env=environment(home))
        return script
    def bootstrap(home, question='update', answer='\n', code=0, config_cancel=False):
        script = download(home)
        t = Terminal(['bash', script], environment(home))
        if question:
            t.expect('Would you like to ' + question + ' the Augment? (Y/n)')
            t.send(answer)
        if config_cancel:
            t.expect('Our first step is to configure the Augment to use an LLM.', 600)
            t.send(b'\x03')
        elif question and answer == '\n':
            # Wait before finish's shorter terminal reap deadline.
            t.expect('Installation/update stopped.' if code else 'The Augment is now updated.', 600)
        output = t.finish(code)
        if question: assert output.count('Would you like to ') == 1, output
        logs.append(dict(case=f'{len(logs)+1}-{question or "refusal"}', output=output))
        (work / 'logs.json').write_text(json.dumps(logs, indent=2) + '\n')
        # Failure logs include normal --help output, which can mention onboarding
        # and providers without invoking either interactive setup flow.
        if question == 'update':
            assert 'Please make a selection' not in output and 'Our first step is to configure' not in output
        return output
    def tree(root):
        return {str(p.relative_to(root)): sha(p) for p in root.rglob('*') if p.is_file() and not p.is_symlink()}
    def unchanged(root, before): assert tree(root) == before
    def finish():
        summary=dict(status='passed',selection=selection,checks=checks,count=len(checks),archive_sha256=sha(archive),bootstrap_sha256=sha(payload/'bootstrap.sh'),scope='Actual downloaded bootstrap, isolated HOME, injected managers; selected boundaries only, no remote/provider-owner operations.')
        (work/'result.json').write_text(json.dumps(summary,indent=2)+'\n');print(json.dumps(summary))
    try:
        if selection=='fresh':
            serve(payload);fresh=work/'final-fresh-home';fresh.mkdir();bootstrap(fresh,'install',code=1,config_cancel=True)
            assert (fresh/'.augment/.augment-shipped.json').is_file();checks.append('exact final downloaded fresh installer hands off to current config and retains installation on cancellation');finish();return
        prepare(old_archive,legacy,info['origin'])
        serve(legacy)
        home = work / 'legacy-home'; home.mkdir(); homes.append(home)
        (home / '.bashrc').write_text('# owner shell sentinel\n')
        if recovery_only:
            # Qualify embedded private-runtime paths, not a launcher that happens
            # to use a shared Node outside the installation.
            missing_node = seam / 'node'
            missing_node.write_text('#!/bin/sh\nexit 1\n'); missing_node.chmod(0o700)
        bootstrap(home, 'install', code=1, config_cancel=True)
        if recovery_only:
            missing_node.unlink()
        root = home / '.augment'; launcher = home / '.local/bin/augment'
        if recovery_only:
            assert (root / 'app/node-runtime/bin/node').is_file()
            assert str(root / 'app/node-runtime/bin/node') in launcher.read_text()
        assert (root / '.augment-shipped.json').is_file() # genuine previously served installer ownership
        checks.append('legacy stock archive fresh install via downloaded bootstrap; automatic config cancel retains registered harness')
        # Synthetic owner belongings only. Keep genuine uncheckpointed WAL and SHM
        # from a process exiting without sqlite close; no live database consumer.
        db = root / 'memory/owner.sqlite'
        db.parent.mkdir(parents=True, exist_ok=True)
        producer = 'import sqlite3,os,sys; c=sqlite3.connect(sys.argv[1]); c.execute("pragma journal_mode=wal"); c.execute("pragma wal_autocheckpoint=0"); c.execute("create table owner_records(id integer primary key, content text)"); c.execute("insert into owner_records(content) values (?)", ("retained owner memory",)); c.commit(); os._exit(0)'
        subprocess.run(['python3', '-c', producer, str(db)], check=True)
        assert Path(str(db) + '-wal').stat().st_size > 0 and Path(str(db) + '-shm').exists()
        legacy_mods = 'Mods' if (root / 'Mods').exists() else 'mods'
        seeds = {('data/diagnostics/runs/owner-evidence.jsonl' if recovery_only else 'diagnostics/runs/owner-evidence.jsonl'): '{"type":"fixture"}\n',
                 'identity/soul.md': '# Synthetic owner\n' + 'unlimited personality evidence ' * 400,
                 'identity/owner.md': 'Synthetic test owner only\n',
                 'workspace/custom.txt': 'workspace sentinel\n',
                 legacy_mods + '/custom-owner/main.py': '# custom mod sentinel\n',
                 'skills/custom/custom-owner/SKILL.md': '---\nname: custom-owner\ndescription: Synthetic test only.\n---\n# custom skill sentinel\n',
                 'backup/kept.txt': 'synthetic backup collection sentinel\n',
                 'config/custom-api.key': 'synthetic-not-a-real-secret\n',
                 'config/webui-auth/auth.json': '{"fixture":"auth sentinel"}\n',
                 'app/runtime/codex/auth.json': '{"fixture":"login sentinel"}\n',
                 'app/temp/background/fixture.sqlite-journal': 'journal sentinel\n',
                 'memory/owner-notes.json': '[]\n'}
        for name, text in seeds.items():
            p = root / name; p.parent.mkdir(parents=True, exist_ok=True); p.write_text(text)
        with (root / 'config/augment.toml').open('a') as f: f.write('\n# owner settings sentinel\n')
        protect = {('data/' + name if name.startswith('diagnostics/') else 'mods/' + name[5:] if name.startswith('Mods/') else name): sha(root / name) for name in seeds}
        for name in ('memory/owner.sqlite', 'memory/owner.sqlite-wal', 'memory/owner.sqlite-shm', 'config/augment.toml'):
            protect[name] = sha(root / name)
        registrations = {str(p): sha(p) for p in [launcher, home / '.profile', home / '.bashrc', home / '.zshrc']}
        serve(payload)
        assert download(home).read_bytes() == (payload / 'bootstrap.sh').read_bytes()
        before = tree(root)
        bootstrap(home, answer='n\n'); unchanged(root, before)
        bootstrap(home, answer=b'\x04'); unchanged(root, before)
        checks.append('update No and EOF cancel with exactly one prompt and zero installation changes')
        # Pinned but deliberately unsafe extraction, then a valid stripped package
        # whose genuinely missing dependencies encounter a failing npm ci seam.
        # Neither is a production payload; their exact bytes remain as evidence.
        for kind in (('unsafe-extraction','dependency-failure') if selection in ('all','preservation') else ()):
            bad_archive = work / (kind + '.tar.gz')
            with tarfile.open(bad_archive, 'w:gz') as out:
                if kind == 'unsafe-extraction':
                    member = tarfile.TarInfo('augment/app/trap'); member.type = tarfile.SYMTYPE; member.linkname = '/outside'
                    out.addfile(member)
                else:
                    with tarfile.open(archive) as source:
                        for member in source:
                            if member.name.startswith('augment/app/node_modules'): continue
                            if member.name in ('manifest.json', 'augment/.augment-shipped.json'):
                                content = json.dumps([x for x in json.load(source.extractfile(member)) if not x['path'].startswith('app/node_modules/')]).encode()
                                member.size = len(content); out.addfile(member, io.BytesIO(content))
                            else: out.addfile(member, source.extractfile(member) if member.isfile() else None)
            bad_payload = work / (kind + '-payload')
            prepare(bad_archive, bad_payload, info['origin']); serve(bad_payload)
            if kind == 'dependency-failure':
                npm = seam / 'npm'; npm.write_text('#!/bin/sh\nif [ "$1" = --version ]; then echo fixture-npm; exit 0; fi\necho INJECTED_NPM_CI_FAILURE >&2\nexit 71\n'); npm.chmod(0o700)
            output = bootstrap(home, code=1)
            assert ('Unsafe archive entry' if kind == 'unsafe-extraction' else 'INJECTED_NPM_CI_FAILURE') in output
            unchanged(root, before)
            if kind == 'dependency-failure': npm.unlink()
        serve(payload)
        if selection in ("all","preservation"):
            checks.append('exact downloaded pinned unsafe archive rejected before extraction; genuine missing dependencies plus injected npm ci failure retain all old root hashes')
        # Native managed service state is injected, never a host mutation.
        unit = home / '.config/systemd/user/augment.service'; unit.parent.mkdir(parents=True)
        unit.write_text('[Service]\nExecStart='+str(root / 'app/cli.ts')+' daemon\n')
        if recovery_only:
            generated = subprocess.run([str(root / 'app/node-runtime/bin/node'), '--input-type=module', '-e', "import {serviceUnit} from './app/install-service.ts';process.stdout.write(serviceUnit(process.argv[1],process.argv[2],process.argv[3],'daemon'));", str(root / 'app/cli.ts'), str(root / 'app/node-runtime/bin/node'), str(root)], cwd=root, env=environment(home), capture_output=True, text=True, check=True)
            unit.write_text(generated.stdout)
            assert 'AUGMENT_DATA_DIR=' + str(root) in unit.read_text()
            registrations[str(unit)] = sha(unit)
            parsed = subprocess.run(['systemd-analyze', 'verify', str(unit)], env=environment(home), capture_output=True, text=True)
            assert parsed.returncode == 0, parsed.stderr
        marker = root / '.augment-installation.json'; owner = json.loads(marker.read_text())
        owner['services'] = [dict(path=str(unit), sha256=sha(unit))]; marker.write_text(json.dumps(owner))
        state = home / 'manager-state.json'; state.write_text(json.dumps(dict(loaded=True, active=selection in ('all','service','recovery'), enabled=True, invocation=1)))
        if recovery_only:
            # Execute the untouched downloaded candidate. Only this isolated
            # Python launcher injects death at transaction boundaries; native
            # managers remain the mandatory HOME-guarded seams above.
            driver = work / 'fault-update.py'
            driver.write_text('''import os,sys,signal,pwd
from pathlib import Path
home=Path(os.environ['HOME'])
assert str(home)==os.environ['AUGMENT_TEST_MANAGER_HOME'] and home!=Path(pwd.getpwuid(os.getuid()).pw_dir)
script=Path(sys.argv[1]);assert script.is_relative_to(home/'.cache/augment-bootstrap')
sys.path.insert(0,str(script.parent));import update as u
fault=os.environ.get('AUGMENT_TEST_RECOVERY_FAULT','')
def die():os.kill(os.getpid(),signal.SIGKILL)
real_exchange=u.exchange
def exchange(a,b):
 if fault=='before-exchange':die()
 real_exchange(a,b)
 if fault=='after-exchange':die()
u.exchange=exchange
real_stop=u.Lifecycle.stop
def stop(self):
 real_stop(self)
 if fault=='after-stop':die()
u.Lifecycle.stop=stop
real_record=u.atomic_record
def record(path,value):
 real_record(path,value)
 if fault=='after-commit' and value.get('phase')=='committed':die()
u.atomic_record=record
u.update(Path(sys.argv[2]),Path(sys.argv[3]))
''')
            shim = seam / 'python3'
            shim.write_text('#!/bin/sh\ncase "$1" in */candidate/app/update.py) exec ' + shlex.quote(sys.executable) + ' ' + shlex.quote(str(driver)) + ' "$@";; *) exec ' + shlex.quote(sys.executable) + ' "$@";; esac\n')
            shim.chmod(0o700)
            for boundary in ((recovery_boundary,) if recovery_boundary else ('after-stop', 'before-exchange', 'after-exchange', 'after-commit')):
                fault = boundary
                output = bootstrap(home, code=137)
                journal = home / '.cache/augment-bootstrap/transaction.json'
                assert journal.is_file() and list(home.glob('.augment-update-*')), boundary
                assert not json.loads(state.read_text())['active'], boundary
                for name, digest in protect.items(): assert sha(root / name) == digest, (boundary, name)
                for p, digest in registrations.items(): assert sha(Path(p)) == digest, (boundary, p)
                # Both external launch arguments still name the canonical root,
                # not the retained update directory. Help executes actual code.
                result = subprocess.run([str(launcher), '--help'], env=environment(home), capture_output=True, text=True, timeout=30)
                assert result.returncode == 0, result.stderr
                fault = ''
                output = bootstrap(home)
                assert 'Recovered interrupted Augment update at its original installation path' in output
                assert not journal.exists() and not list(home.glob('.augment-update-*'))
                assert json.loads(state.read_text())['active']
                assert not list((home / 'run').rglob('90-augment-update.conf'))
                for name, digest in protect.items(): assert sha(root / name) == digest, (boundary, name)
                for p, digest in registrations.items(): assert sha(Path(p)) == digest, (boundary, p)
                checks.append('SIGKILL ' + boundary + ': installed launcher remains usable; normal installer retry recovers exact root/registrations/belongings and active service intent')
            shim.unlink()
            bootstrap(home)
            checks.append('repeated native update after recovery succeeds without leftover transaction or override')
            summary = dict(status='passed', checks=checks, count=len(checks), archive_sha256=sha(archive), bootstrap_sha256=sha(payload / 'bootstrap.sh'), scope='Actual downloaded stock installer under controlling PTY; isolated synthetic HOME, injected native manager and external boundary kill launcher; no owner or provider changes.')
            (work / 'result.json').write_text(json.dumps(summary, indent=2) + '\n')
            print(json.dumps(summary))
            return
        if selection in ('all','service'):
            output = bootstrap(home)
            assert 'Stopping Augment' in output and 'Restarting previously running augment.service' in output
            calls = [json.loads(line) for line in (home / 'manager-calls.jsonl').read_text().splitlines()]
            assert any('stop' in c for c in calls) and any('start' in c for c in calls), calls
            assert json.loads(state.read_text())['active'] and json.loads(state.read_text())['enabled']
            checks.append('running owned native service automatically stopped and restored by exact injected manager; runtime no-force-kill override cleaned; enabled state unchanged')
            assert not list((home / 'run').rglob('90-augment-update.conf'))
        if selection=='service':
            for name,digest in protect.items():assert sha(root/name)==digest,name
            finish();return
        data = json.loads(state.read_text()); data['active'] = False; state.write_text(json.dumps(data))
        before = tree(root)
        if selection in ('all','admission'):
            consumer = subprocess.Popen(['python3', '-c', 'import os,sys,time; os.chdir(sys.argv[1]); time.sleep(120)', str(root)], env=environment(home))
            output = bootstrap(home, code=1)
            assert 'Cannot gracefully close target consumer PID' in output and consumer.poll() is None
            unchanged(root, before)
            consumer.terminate(); consumer.wait(timeout=5); consumer = None
            checks.append('live idle owner consumer refused and left alive; owner closes normally, then retries')
        bootstrap(home)
        for name, digest in protect.items(): assert sha(root / name) == digest, name
        for p, digest in registrations.items(): assert sha(Path(p)) == digest, p
        updated = json.loads(marker.read_text()); assert updated['ino'] == root.stat().st_ino and updated['services'] == owner['services']
        assert not json.loads(state.read_text())['active'] and json.loads(state.read_text())['enabled']
        with tarfile.open(archive) as tar: manifest = json.load(tar.extractfile('manifest.json'))
        verified = 0
        for item in manifest:
            if item['path'].startswith(('config/', 'identity/', 'memory/', 'skills/')): continue
            assert sha(root / item['path']) == item['sha256'], item['path']; verified += 1
        checks.append(f'legacy -> final payload update: {verified} app/tool/mod/dependency hashes match; every seeded owner file, SQLite/WAL/SHM and external registration byte unchanged; stopped enabled service stays stopped/enabled')
        bootstrap(home)
        for name, digest in protect.items(): assert sha(root / name) == digest, name
        checks.append('repeat update succeeds; config/login/onboarding never rerun; preserved-file hashes unchanged')
        # Test database records in a copy, avoiding SQLite observer writes to the
        # protected fixture and retaining the original sidecar bytes as evidence.
        dbcopy = work / 'db-readback'; dbcopy.mkdir()
        for p in db.parent.glob('owner.sqlite*'): shutil.copy2(p, dbcopy / p.name)
        with sqlite3.connect(dbcopy / db.name) as connection:
            assert connection.execute('select id, content from owner_records').fetchall() == [(1, 'retained owner memory')]
        checks.append('functional SQLite owner records survive WAL replay on a readback copy')
        if selection=='preservation':finish();return
        fixture = ModelFixture()
        chat = None
        try:
            configfile = root / 'config/augment.toml'; original = configfile.read_bytes()
            text = original.decode().replace('[provider]', '[provider]\ntype = "openai-compatible"\nmodel = "offline-fixture"\nbase_url = "' + fixture.base + '"').replace('first_run = true', 'first_run = false')
            configfile.write_text(text)
            if selection in ('all','admission'):
                chat = Terminal([launcher], environment(home)); chat.expect('YOU', 30)
                chat_before = tree(root)
                output = bootstrap(home)
                assert 'Stopping Augment' in output
                chat.finish(); chat = None
                assert fixture.requests == [] and fixture.auth == []
            if selection in ('all','drain'):
                fixture.delay=8
                chat = Terminal([launcher], environment(home)); chat.expect('/help for commands', 30)
                chat.send('offline in-flight conversation must survive update\r')
                deadline=time.monotonic()+30
                while not fixture.requests and time.monotonic()<deadline:chat.pump(.05)
                assert fixture.requests
                pumping=threading.Event()
                def drain_chat():
                    while not pumping.is_set():chat.pump(.05)
                reader=threading.Thread(target=drain_chat,daemon=True);reader.start()
                try:bootstrap(home)
                finally:pumping.set();reader.join()
                chat_output=chat.finish(); chat=None
                assert 'Waiting for the current turn to be saved' in chat_output
                with sqlite3.connect('file:'+str(root/'memory/mainmemory.db')+'?mode=ro',uri=True) as transcript:
                    saved='\n'.join(row[0] for row in transcript.execute('SELECT content FROM messages ORDER BY rowid'))
                assert 'offline in-flight conversation must survive update' in saved
                assert 'Offline config fixture tool turn complete.' in saved
                assert len(fixture.requests)==3
                checks.append('actual busy installed CLI drains offline HTTP model/tool/reply turn during downloaded update; complete transcript persists; no replay or terminal relaunch')
            configfile.write_bytes(original)
        finally:
            if chat and chat.p.poll() is None: chat.p.terminate(); chat.p.wait(timeout=5)
            fixture.close()
        if selection in ('all','admission'):checks.append('actual installed owner terminal held idle at YOU prompt automatically drains/exits during update; terminal restored; zero provider/auth requests; no automatic chat restart')
        if selection in ('all','admission'):
            # Root, marker, shipped-path and launcher traps.
            outside = work / 'outside'; outside.mkdir(); (outside / 'sentinel').write_text('outside intact')
            for kind in ('unrecognized', 'root-symlink', 'marker-symlink', 'code-symlink', 'launcher-symlink'):
                before = tree(root)
                if kind in ('unrecognized', 'root-symlink'):
                    root.rename(home / 'saved-product')
                    if kind == 'unrecognized': root.mkdir(); (root / 'owner.txt').write_text('unrecognized')
                    else: root.symlink_to(outside, target_is_directory=True)
                elif kind == 'marker-symlink': marker.rename(root / 'saved-marker'); marker.symlink_to(root / 'saved-marker')
                elif kind == 'code-symlink': (root / 'app/cli.ts').rename(root / 'app/saved-cli'); (root / 'app/cli.ts').symlink_to(outside / 'sentinel')
                else: launcher.rename(launcher.with_name('saved-launcher')); launcher.symlink_to(launcher.with_name('saved-launcher'))
                bootstrap(home, question=None if kind in ('unrecognized', 'root-symlink', 'marker-symlink') else 'update', code=1)
                if kind in ('unrecognized', 'root-symlink'):
                    if root.is_symlink(): root.unlink()
                    else: shutil.rmtree(root)
                    (home / 'saved-product').rename(root)
                elif kind == 'marker-symlink': marker.unlink(); (root / 'saved-marker').rename(marker)
                elif kind == 'code-symlink': (root / 'app/cli.ts').unlink(); (root / 'app/saved-cli').rename(root / 'app/cli.ts')
                else: launcher.unlink(); launcher.with_name('saved-launcher').rename(launcher)
                unchanged(root, before)
                assert (outside / 'sentinel').read_text() == 'outside intact'
            checks.append('unrecognized directory, root/marker/code/launcher symlinks refused; outside sentinel and restored owner root unchanged')
        if selection!='all':finish();return
        # Native uninstall still owns the exchanged root and exact registrations.
        p = subprocess.run([str(launcher), 'uninstall'], input='yes\n', text=True, capture_output=True, env=environment(home), timeout=30)
        assert p.returncode == 0 and not root.exists() and not launcher.exists(), p.stdout + p.stderr
        assert (home / '.bashrc').read_text() == '# owner shell sentinel\n'
        checks.append('updated native uninstall accepts new inode/service ownership and removes only owned root/registrations through injected manager')
        # Final stock payload must fresh-install too, retaining automatic config.
        fresh = work / 'final-fresh-home'; fresh.mkdir(); homes.append(fresh)
        bootstrap(fresh, 'install', code=1, config_cancel=True)
        assert (fresh / '.augment/.augment-shipped.json').is_file()
        checks.append('exact final downloaded payload fresh install still hands off to config and retains installation on cancel')
        summary = dict(status='passed', checks=checks, count=len(checks), archive=info['archive'], archive_sha256=sha(archive), bootstrap_sha256=sha(payload / 'bootstrap.sh'), protected_sha256=protect, scope='Pinned LAN URL curl-routed to local exact-allowlist server. All manager calls injected. Synthetic owner only, no real provider/auth or remote writes.')
        (work / 'result.json').write_text(json.dumps(summary, indent=2) + '\n')
        print(json.dumps(summary))
    finally:
        if consumer and consumer.poll() is None: consumer.terminate(); consumer.wait(timeout=5)
        for server, thread in servers: server.shutdown(); server.server_close(); thread.join()


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--payload', type=Path, required=True); p.add_argument('--old-archive', type=Path); p.add_argument('--work', type=Path, required=True); p.add_argument('--node', type=Path, required=True)
    p.add_argument('--recovery-only', action='store_true', help='Focused interrupted-update/retry boundaries, no model or uninstall checks')
    p.add_argument('--recovery-boundary', choices=('after-stop', 'before-exchange', 'after-exchange', 'after-commit'), help='Rerun only the selected changed boundary; reuse other existing evidence')
    p.add_argument('--selection',choices=('all','preservation','service','admission','drain','fresh','recovery'),default='all')
    a=p.parse_args()
    if a.selection!='fresh' and a.old_archive is None:p.error('--old-archive is required except for --selection fresh')
    main(a.payload.resolve(),a.old_archive.resolve() if a.old_archive else None,a.work.resolve(),a.node.resolve(),a.recovery_only,a.recovery_boundary,a.selection)
