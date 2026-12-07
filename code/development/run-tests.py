#!/usr/bin/env python3
"""Small, serial test selector. List every suite; run each selected entry once."""
import argparse
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

CODE = Path(__file__).resolve().parent.parent
QUICK = set('branding clock configured-name core-config core-context core-terminal core-provider core-web core-patch core-identity core-tools core-agent core-process core-session skins terminal-theme tool-usage-guides structured-tool-arguments fresh-defaults'.split())
SLOW = set('webui-service webui-lan webui-communication-browser webui-media-lifecycle avatar-live avatar-window backup-terminal backup-restore skill-review-scheduler-smoke diagnostics backup_engine_test test_update_processes test_installer_ux test_linux_prerequisites'.split())
PACKAGE = set('release codex-bundle installer installer-usability linux-bootstrap linux-installer linux-service uninstall build-2 version pipeline_test build_identity_test build_label_test test_distribution test_update'.split())

def name(path):
    return path.name.removesuffix('.test.ts').removesuffix('.py')

def inventory():
    rows = []
    for p in sorted((CODE/'development').rglob('*')):
        if not p.is_file():
            continue
        if p.name.endswith('.test.ts') or p.suffix == '.py' and (p.name.startswith(('test_', 'exercise_')) or p.name.endswith('_test.py')):
            key = name(p)
            group = 'tools' if p.name.startswith('exercise_') else 'quick' if key in QUICK or key == 'run_tests_test' else 'slow' if key in SLOW else 'package' if key in PACKAGE else 'integration'
            rows.append(dict(path=str(p.relative_to(CODE)), name=key, group=group))
    return rows

def run(command, timeout):
    # A new session contains only this invocation and its owned fixture children.
    child = subprocess.Popen(command, cwd=CODE, start_new_session=True)
    try:
        return child.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        print(f'TIMEOUT after {timeout}s: {command}', flush=True)
        os.killpg(child.pid, signal.SIGTERM)
        try:
            child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
        return 124

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--group', choices=('quick','integration','slow','package','full','tools'), default=None)
    parser.add_argument('--select', action='append', default=[], help='Exact suite name or code-relative path; repeatable')
    parser.add_argument('--language', choices=('all','ts','python'), default='all')
    parser.add_argument('--list', action='store_true')
    parser.add_argument('--json', action='store_true', help='JSON inventory (with --list)')
    parser.add_argument('--timeout', type=float, default=120, help='Per-entry outer bound in seconds')
    parser.add_argument('arguments', nargs=argparse.REMAINDER, help='Arguments for ONE explicitly selected final-package exercise, after --')
    args = parser.parse_args()
    if args.timeout <= 0:
        parser.error('--timeout must be positive')
    rows = inventory()
    for selection in args.select:
        if not any(selection in (r['name'], r['path']) for r in rows):
            parser.error('Unknown selection: '+selection)
    if args.select:
        rows = [r for r in rows if any(s in (r['name'],r['path']) for s in args.select)]
    if args.group and args.group != 'full':
        rows = [r for r in rows if r['group'] == args.group]
    elif not args.list and not args.select:
        rows = [r for r in rows if r['group'] != 'tools'] if args.group == 'full' else [r for r in rows if r['group'] == 'quick']
    if args.language != 'all':
        rows = [r for r in rows if r['path'].endswith('.ts' if args.language == 'ts' else '.py')]
    if args.list:
        print(json.dumps(rows, indent=2) if args.json else '\n'.join(f"{r['group']:11} {r['path']}" for r in rows))
        return 0
    if not rows:
        parser.error('Selection is empty')
    extra = args.arguments[1:] if args.arguments[:1] == ['--'] else args.arguments
    if extra and (len(rows) != 1 or rows[0]['group'] != 'tools'):
        parser.error('Exercise arguments require one explicitly selected tool')
    if any(r['group'] == 'tools' for r in rows) and (not args.select or len(rows) != 1):
        parser.error('Select one final-package exercise and supply its explicit inputs after --; --list --group tools lists them')
    node = shutil.which('node')
    if node:
        version = subprocess.run([node, '--version'], capture_output=True, text=True, timeout=5)
        if version.returncode or int(version.stdout.strip().lstrip('v').split('.')[0]) < 24:
            node = None
    failures = 0
    for row in rows:
        path = row['path']
        if path.endswith('.ts') and not node:
            print('SKIP capability node>=24 unavailable: '+path, flush=True)
            continue
        command = [node, '--test', '--test-concurrency=1', path] if path.endswith('.ts') else [sys.executable, path, *extra]
        print('RUN '+json.dumps(command), flush=True)
        start = time.monotonic()
        code = run(command, args.timeout)
        print(f'RESULT {path} exit={code} seconds={time.monotonic()-start:.3f}', flush=True)
        failures += code != 0
    return 1 if failures else 0

if __name__ == '__main__':
    sys.exit(main())
