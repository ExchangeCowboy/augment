#!/usr/bin/env python3
"""Small, serial test selector. List every suite; run each selected entry once."""
import argparse
import json
import math
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

CODE = Path(__file__).resolve().parent.parent
QUICK = set('branding configured-name core-config skins terminal-theme tool-usage-guides'.split())
SLOW = set('webui-service webui-lan webui-communication-browser webui-media-lifecycle avatar-live avatar-window backup-terminal backup-restore skill-review-scheduler-smoke diagnostics backup_engine_test test_update_processes test_installer_ux test_linux_prerequisites'.split())
# Outer bounds include the whole file, not one test. Installer suites contain multiple
# 60s subprocess cases; package/slow therefore allow 10min, with an explicit override.
LIMITS = dict(quick=60, integration=180, slow=600, package=600, tools=1800)
PACKAGE = set('release codex-bundle installer installer-usability linux-bootstrap linux-installer linux-service uninstall build-2 version pipeline_test build_identity_test build_label_test build_release_test test_distribution test_update'.split())

def name(path):
    return path.name.removesuffix('.test.ts').removesuffix('.py').removesuffix('.ts').removesuffix('.mjs')

def inventory():
    probes=json.loads((CODE/'development/test-probes.json').read_text())
    rows = []
    for p in sorted((CODE/'development').rglob('*')):
        if not p.is_file():
            continue
        relative=str(p.relative_to(CODE))
        if p.name.endswith('.test.ts') or p.suffix == '.py' and (p.name.startswith(('test_', 'exercise_')) or p.name.endswith('_test.py')) or relative in probes:
            key = name(p)
            group = 'tools' if p.name.startswith('exercise_') else 'quick' if key in QUICK or key == 'run_tests_test' else 'slow' if key in SLOW else 'package' if key in PACKAGE else 'integration'
            metadata=probes.get(relative,{})
            group=metadata.get('group',group)
            kind=metadata.get('kind','tool' if group=='tools' else 'suite')
            if kind in ('owned-helper','fixture-library'):group='helpers'
            elif kind=='tool':group='tools'
            rows.append(dict(path=relative,name=key,group=group,kind=kind,timeout=LIMITS.get(group),**{k:v for k,v in metadata.items() if k not in ('kind','group')}))
    return rows

class Interrupted(Exception):
    def __init__(self, signum):
        self.signum = signum

def stop_group(child, grace=3):
    # Keep the group ID even if its leader has already exited. Never discover by name/port.
    def send(sig):
        try:os.killpg(child.pid, sig)
        except ProcessLookupError:pass
    send(signal.SIGTERM)
    end = time.monotonic()+grace
    while time.monotonic()<end:
        child.poll()  # reap the leader, allowing an empty group to disappear
        try:os.killpg(child.pid, 0)
        except ProcessLookupError:break
        time.sleep(.02)
    send(signal.SIGKILL)
    child.wait()

def run(command, timeout):
    child = subprocess.Popen(command, cwd=CODE, start_new_session=True)
    previous = {sig:signal.getsignal(sig) for sig in (signal.SIGINT,signal.SIGTERM)}
    def interrupted(signum, _frame):raise Interrupted(signum)
    for sig in previous:signal.signal(sig, interrupted)
    try:
        code = child.wait(timeout=timeout)
        return 128-code if code < 0 else code
    except subprocess.TimeoutExpired:
        print(f'TIMEOUT after {timeout}s: {command}', flush=True)
        return 124
    except (Interrupted, KeyboardInterrupt) as error:
        signum = error.signum if isinstance(error, Interrupted) else signal.SIGINT
        print(f'INTERRUPTED signal={signum}: {command}', flush=True)
        return 128+signum
    finally:
        # Also clean leftover owned descendants after normal leader exit.
        for sig in previous:signal.signal(sig, signal.SIG_IGN)
        try:stop_group(child)
        finally:
            for sig, handler in previous.items():signal.signal(sig,handler)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--group', choices=('quick','integration','slow','package','full','tools','helpers'), default=None)
    parser.add_argument('--select', action='append', default=[], help='Exact suite name or code-relative path; repeatable')
    parser.add_argument('--language', choices=('all','ts','python'), default='all')
    parser.add_argument('--list', action='store_true', help='List exactly the selected execution membership')
    parser.add_argument('--inventory', action='store_true', help='List every entry, including separately selected final-package tools')
    parser.add_argument('--json', action='store_true', help='JSON inventory (with --list)')
    parser.add_argument('--timeout', type=float, help='Override per-entry group bound in seconds; inventory lists defaults')
    parser.add_argument('arguments', nargs=argparse.REMAINDER, help='Arguments for ONE explicitly selected final-package exercise, after --')
    args = parser.parse_args()
    if args.timeout is not None and (not math.isfinite(args.timeout) or args.timeout <= 0):
        parser.error('--timeout must be finite and positive')
    rows = inventory()
    for selection in args.select:
        if not any(selection in (r['name'], r['path']) for r in rows):
            parser.error('Unknown selection: '+selection)
    if args.select:
        rows = [r for r in rows if any(s in (r['name'],r['path']) for s in args.select)]
    if args.inventory and (args.select or args.group):
        parser.error('--inventory is the all-entry view; use --list for a selection')
    if args.group == 'full':
        rows = [r for r in rows if r['kind'] == 'suite']
    elif args.group:
        rows = [r for r in rows if r['group'] == args.group]
    elif not args.select and not args.inventory:
        rows = [r for r in rows if r['group'] == 'quick']
    if args.language != 'all':
        rows = [r for r in rows if r['path'].endswith('.ts' if args.language == 'ts' else '.py')]
    if args.list or args.inventory:
        print(json.dumps(rows, indent=2) if args.json else '\n'.join(f"{r['group']:11} {r['path']}" for r in rows))
        return 0
    if not rows:
        parser.error('Selection is empty')
    if any(r['kind'] in ('owned-helper','fixture-library') for r in rows):
        parser.error('Owned helper/library is not independently runnable; select its named owner')
    extra = args.arguments[1:] if args.arguments[:1] == ['--'] else args.arguments
    if any(r['kind']=='tool' for r in rows) and not extra:
        parser.error('Tool requires explicit fixture/package inputs; consult its header and inventory')
    if extra and (len(rows) != 1 or rows[0]['group'] != 'tools'):
        parser.error('Exercise arguments require one explicitly selected tool')
    if any(r['group'] == 'tools' for r in rows) and (not args.select or len(rows) != 1):
        parser.error('Select one final-package exercise and supply its explicit inputs after --; --list --group tools lists them')
    node = shutil.which('node')
    if node:
        version = subprocess.run([node, '--version'], capture_output=True, text=True, timeout=5)
        if version.returncode or int(version.stdout.strip().lstrip('v').split('.')[0]) < 24:
            node = None
    failures = executed = skipped = 0
    interrupted_code = 0
    for row in rows:
        path = row['path']
        if (path.endswith(('.ts','.mjs')) or row.get('requires_node')) and not node:
            print('SKIP capability node>=24 unavailable: '+path, flush=True)
            skipped += 1
            continue
        command = ([node,'--test','--test-concurrency=1',path] if row['kind']=='suite' else [node,path,*extra]) if path.endswith(('.ts','.mjs')) else [sys.executable,path,*extra]
        print('RUN '+json.dumps(command), flush=True)
        start = time.monotonic()
        code = run(command, args.timeout if args.timeout is not None else row["timeout"])
        executed += 1
        print(f'RESULT {path} exit={code} seconds={time.monotonic()-start:.3f}', flush=True)
        failures += code != 0
        if code in (130,143):
            interrupted_code = code
            break
    print(f'SUMMARY selected={len(rows)} executed={executed} skipped={skipped} failed={failures} not_run={len(rows)-executed-skipped}', flush=True)
    if not executed:
        print('NOT VERIFIED: no selected suite executed', flush=True)
        return 3
    if skipped:print('PARTIAL: capability-skipped boundaries are not verified', flush=True)
    return interrupted_code or (1 if failures else 0)

if __name__ == '__main__':
    sys.exit(main())
