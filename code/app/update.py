#!/usr/bin/env python3
"""Linux bootstrap update with scoped graceful shutdown and service restoration."""
import ctypes
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
sys.path.insert(0, str(Path(__file__).resolve().parent))
from update_processes import Lifecycle, start_time

MARKER = '.augment-installation.json'
SHIPPED = '.augment-shipped.json'
PROTECTED = ('config/', 'identity/', 'memory/', 'skills/', 'workspace/', 'private/', 'data/', 'backup/',
             'app/runtime/', 'app/temp/', 'app/logs/', 'app/node-runtime/')


def regular(path):
    return stat.S_ISREG(path.lstat().st_mode)


def ownership(root):
    home = Path(os.environ['HOME'])
    if home.resolve() != home or root != home / '.augment' or root.is_symlink() or not root.is_dir():
        raise ValueError('Unsafe installation root or HOME; no update performed.')
    if not regular(root / MARKER) or root / 'development' in root.iterdir():
        raise ValueError('Unrecognized installation; no update performed.')
    o = json.loads((root / MARKER).read_text())
    info = root.stat()
    if info.st_uid != os.getuid() or (root / MARKER).stat().st_uid != os.getuid():
        raise ValueError('Installation belongs to another UID; no update performed.')
    if (o.get('version'), o.get('root'), o.get('home'), o.get('dev'), o.get('ino')) != (1, str(root), str(home), info.st_dev, info.st_ino):
        raise ValueError('Installation ownership mismatch; no update performed.')
    launcher = home / '.local/bin/augment'
    if o.get('launcher') != str(launcher) or launcher.parent.resolve() != launcher.parent or not regular(launcher) or launcher.read_text() != o.get('launcherText'):
        raise ValueError('Launcher ownership changed; no update performed.')
    for name in ('app', 'config'):
        if (root / name).is_symlink() or not (root / name).is_dir():
            raise ValueError('Unsafe installation directory: ' + name)
    for p in o.get('profiles', []):
        p = Path(p)
        if p not in [home / n for n in ('.profile', '.bashrc', '.zshrc')] or p.parent.resolve() != p.parent or not regular(p):
            raise ValueError('Unsafe PATH registration.')
    if not isinstance(o.get('services'), list):
        raise ValueError('Invalid service ownership.')
    return o


def quiescent(root, o):
    lifecycle = Lifecycle(root, o)
    if any(state['ActiveState'] == 'active' for _, state in lifecycle.services()):
        raise ValueError('Target service started during update; no exchange performed.')
    lifecycle.quiescent()


def manifest(root):
    if not regular(root / SHIPPED):
        raise ValueError('Shipped manifest must be a regular file.')
    entries = json.loads((root / SHIPPED).read_text())
    paths = set()
    for item in entries:
        name = item['path']
        p = PurePosixPath(name)
        if p.is_absolute() or '..' in p.parts or str(p) != name or not p.parts or p.parts[0] not in ('app', 'tools', 'Mods', 'mods', 'config', 'identity', 'skills', 'memory') or name in paths:
            raise ValueError('Unsafe shipped manifest.')
        paths.add(name)
    return entries


def safe_target(root, name):
    target = root / name
    for p in [target, *target.parents]:
        if p == root:
            break
        if p.is_symlink():
            raise ValueError('Symlink in shipped update path: ' + name)
    return target


def exchange(a, b):
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(-100, os.fsencode(a), -100, os.fsencode(b), 2):
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def snapshot(root):
    """Detect short-lived writers during staging, not just still-running PIDs."""
    result = {}
    for base, directories, files in os.walk(root, followlinks=False):
        for name in directories + files:
            p = Path(base) / name
            info = p.lstat()
            if stat.S_ISLNK(info.st_mode):
                value = ('link', os.readlink(p))
            elif stat.S_ISREG(info.st_mode):
                h = hashlib.sha256()
                with p.open('rb') as f:
                    for chunk in iter(lambda: f.read(1024 * 1024), b''): h.update(chunk)
                value = ('file', info.st_mode, h.hexdigest())
            elif stat.S_ISDIR(info.st_mode):
                value = ('directory', info.st_mode)
            else:
                raise ValueError('Special file in installation; stop consumers and review: ' + str(p))
            result[str(p.relative_to(root))] = value
    return result


def atomic_record(path, value):
    temporary = path.with_name('.' + path.name + '.' + os.urandom(12).hex())
    try:
        with temporary.open('x') as f:
            os.chmod(temporary, 0o600)
            json.dump(value, f)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, path)
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try: os.fsync(fd)
        finally: os.close(fd)
    finally:
        temporary.unlink(missing_ok=True)


def identity(path):
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise ValueError('Unsafe update transaction directory; copies retained.')
    return [info.st_dev, info.st_ino]


def fingerprint(root):
    return hashlib.sha256(json.dumps(snapshot(root), sort_keys=True).encode()).hexdigest()


def transaction_path(root):
    return root.parent / '.cache/augment-bootstrap/transaction.json'


def recover(root):
    """Caller holds the bootstrap directory lock. Never move/rebind a live root.

    An unverified cutover is reversed only if its candidate is byte-unchanged
    and has no consumers. Completed cutovers keep the accepted root. A later
    owner edit, unknown inode or changed registration retains both copies.
    """
    path = transaction_path(root)
    if not os.path.lexists(path): return
    if not regular(path) or path.stat().st_uid != os.getuid() or path.stat().st_size > 1024 * 1024:
        raise ValueError('Unsafe update recovery record; nothing changed.')
    record = json.loads(path.read_text())
    work = root.parent / record.get('work', '')
    if (record.get('version') != 1 or record.get('root') != str(root)
            or work.parent != root.parent or not work.name.startswith('.augment-update-')
            or record.get('phase') not in ('preparing', 'prepared', 'committed', 'rolled-back')):
        raise ValueError('Invalid update recovery record; nothing changed.')
    current = identity(root)
    if current not in (record['original'], record.get('candidate')):
        raise ValueError('Update recovery root inode changed; copies retained.')
    o = ownership(root)
    if o['services'] != record['services']:
        raise ValueError('Service registration changed; update recovery copies retained.')
    stage = work / 'product'
    if os.path.lexists(work):
        if identity(work) != record['workIdentity']:
            raise ValueError('Update recovery directory changed; copies retained.')
    elif record['phase'] not in ('committed', 'rolled-back'):
        raise ValueError('Update recovery copy missing; nothing changed.')
    lifecycle = Lifecycle(root, o)
    lifecycle.running = record['running']
    lifecycle.overrides = [(unit, Path(name)) for unit, name in record['overrides']]
    lifecycle.recovery_plan()
    admission = root.parent / '.cache/augment-bootstrap/updating.json'
    claim = dict(root=str(root), pid=os.getpid(), start=start_time(Path('/proc/self')))
    # The old updater is dead. Replace its stale admission before inspecting a
    # candidate, so cooperative launches cannot enter the recovery cutover gap.
    atomic_record(admission, claim)
    lifecycle.recovery_owner = claim
    try:
        if current == record.get('candidate') and record['phase'] != 'committed':
            if identity(stage) != record['original']:
                raise ValueError('Original recovery copy changed; nothing changed.')
            if fingerprint(root) != record['candidateFingerprint']:
                raise ValueError('Installation changed since interrupted cutover; both copies retained. No owner edits were rolled back. Close Augment normally and review the retained recovery copies before retrying.')
            quiescent(root, o)
            exchange(root, stage)
            record['phase'] = 'rolled-back'
            atomic_record(path, record)
            ownership(root)
        # The inode is authoritative even if death/journal I/O failure happened
        # after rollback's exchange but before its phase checkpoint.
        lifecycle.recover()
        if work.exists(): shutil.rmtree(work)
        path.unlink()
        print('Recovered interrupted Augment update at its original installation path. Retry continues safely.', flush=True)
    finally:
        # Never remove another operation's replacement record on a failed retry.
        try:
            if regular(admission) and json.loads(admission.read_text()) == claim:
                admission.unlink()
        except (OSError, ValueError):
            pass


def update(root, incoming):
    # No compatibility/migration layer: refuse old memory before any stop/write.
    if (incoming / 'mods/remember/mod.toml').exists():
        old = ['memory/memory.md','memory/today.db','memory/memory.db','memory/corememory.db','memory/memories.sqlite','memory/history']
        if any((root / name).exists() for name in old):
            raise ValueError('Legacy conversation memory detected. This release requires an explicit owner-managed fresh installation; existing data was not changed.')
    o = ownership(root)
    entries = manifest(incoming)
    for item in entries:
        p = safe_target(incoming, item['path'])
        if not regular(p) or hashlib.sha256(p.read_bytes()).hexdigest() != item['sha256']:
            raise ValueError('Incoming manifest hash mismatch: ' + item['path'])
    # Serialize installers without changing the live installation or its inode.
    # Lock the already-owned bootstrap cache directory, not a new unregistered
    # home file. Its inode is stable across root exchanges and leaves no lockfile
    # for native uninstall to orphan. Never unlink an advisory lock inode.
    lockpath = root.parent / '.cache/augment-bootstrap'
    if lockpath.resolve() != lockpath:
        raise ValueError('Unsafe bootstrap cache path.')
    fd = os.open(lockpath, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        if os.fstat(fd).st_uid != os.getuid():
            raise ValueError('Unsafe bootstrap cache owner.')
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        recover(root)
        o = ownership(root)
        lifecycle = Lifecycle(root, o)
        work = Path(tempfile.mkdtemp(prefix='.augment-update-', dir=root.parent))
        stage = work / 'product'
        record = dict(version=1, root=str(root), work=work.name, workIdentity=identity(work),
                      original=identity(root), services=o['services'], phase='preparing', running=[], overrides=[])
        journal = transaction_path(root)
        def checkpoint():
            record['running'] = [unit for unit, _ in lifecycle.overrides]
            record['overrides'] = [(unit, str(path)) for unit, path in lifecycle.overrides]
            atomic_record(journal, record)
        lifecycle.checkpoint = checkpoint
        atomic_record(journal, record)
        swapped = False
        committed = False
        try:
            lifecycle.stop()
            before = snapshot(root)
            shutil.copytree(root, stage, symlinks=True)
            if snapshot(stage) != before:
                raise ValueError('Installation changed while being copied; retry with all consumers stopped.')
            if (stage / 'Mods').exists():
                if (stage / 'mods').exists() or (stage / 'Mods').is_symlink():
                    raise ValueError('Conflicting or unsafe Mods/mods directories; no merge performed.')
                (stage / 'Mods').rename(stage / 'mods')
            # The same serialized migration helper is used by normal runtime.
            from mod_data import migrate_existing
            migrate_existing(stage)
            migration_file = incoming / 'app/remaining-mods-migration.json'
            migration = json.loads(migration_file.read_text()) if migration_file.exists() else {}
            old = manifest(root) if (root / SHIPPED).exists() else []
            old = [{**item, 'path': 'mods/' + item['path'][5:] if item['path'].startswith('Mods/') else item['path']} for item in old]
            # First-generation registered installs lack a shipped inventory. New
            # release paths are authoritative; unknown legacy files remain intact.
            newnames = {item['path'] for item in entries}
            for item in old:
                name = item['path']
                if name not in newnames and not name.startswith(PROTECTED) and name not in migration.get('guides', {}) and name not in migration.get('retiredFiles', {}):
                    p = safe_target(stage, name)
                    if p.exists():
                        p.unlink()
            # Skill conversion retires only the two exact legacy executables and manifests.
            if 'mods/vault/mod.toml' in newnames:
                from retired_paths import retire_stock_paths
                retire_stock_paths(stage, migration_file)
            if 'mods/load-skill/mod.toml' in newnames:
                for tool in ('load_skill', 'save_skill'):
                    for filename in ('tool.json', tool + '.ts'):
                        p = safe_target(stage, 'tools/' + tool + '/' + filename)
                        if p.exists():
                            p.unlink()
            # Cortex's pre-inventory tool paths otherwise survive the overlay and
            # collide with mods/cortex. Keep owner-added files in that directory.
            if 'mods/cortex/mod.toml' in newnames:
                for name in ('tools/cortex/tool.json', 'tools/cortex/cortex.ts', 'tools/cortex/store.ts'):
                    p = safe_target(stage, name)
                    if p.exists():
                        p.unlink()
            # Dream keeps its old data/revisions root and exact persisted transaction IDs.
            if 'mods/dream/mod.toml' in newnames:
                for filename in ('tool.json', 'dream.ts', 'runtime.ts', 'dream.md', 'dream-harness.md', 'schedule-dream.ps1'):
                    p = safe_target(stage, 'tools/dream/' + filename)
                    if p.exists():
                        p.unlink()
            # Retire only Web's old executable paths and stock guide, even without inventory.
            if 'mods/web/mod.toml' in newnames:
                for name in ('app/dependencies/html.ts', 'app/dependencies/cheerio.ts'):
                    p = safe_target(stage, name)
                    if p.exists():
                        p.unlink()
                for tool in ('web_read', 'web_search'):
                    for filename in ('tool.json', tool + '.ts', tool.replace('_', '-') + '.ts'):
                        p = safe_target(stage, 'tools/' + tool + '/' + filename)
                        if p.exists():
                            p.unlink()
                guide = safe_target(stage, 'skills/web-research/SKILL.md')
                if guide.exists():
                    content = guide.read_bytes()
                    shipped = (incoming / 'mods/web/skills/web-research/SKILL.md').read_bytes()
                    if content != shipped:
                        kept = safe_target(stage, 'skills/web-research/SKILL.pre-web-mod.md')
                        if kept.exists() and kept.read_bytes() != content:
                            raise ValueError('Conflicting preserved web-research guide; original installation was not changed.')
                        kept.write_bytes(content)
                    guide.unlink()
            # The incoming manifest names only exact retired shipped paths; belongings stay.
            for mod, paths in migration.get('tools', {}).items():
                if mod == 'onboarding' or 'mods/' + mod + '/mod.toml' in newnames:
                    for name in paths:
                        p = safe_target(stage, name)
                        if p.exists(): p.unlink()
            if 'mods/a2a/mod.toml' in newnames:
                for name in migration.get('retiredApp', []):
                    p = safe_target(stage, name)
                    if p.exists(): p.unlink()
            for name, guide in migration.get('guides', {}).items():
                p = safe_target(stage, name)
                if (guide['mod'] == 'onboarding' or 'mods/' + guide['mod'] + '/mod.toml' in newnames) and p.exists():
                    content = p.read_bytes()
                    if hashlib.sha256(content).hexdigest() != guide['sha256']:
                        if not name.endswith('/SKILL.md'): continue  # Already inert support document.
                        kept = safe_target(stage, name.replace('SKILL.md', 'SKILL.pre-mod.md'))
                        if kept.exists() and kept.read_bytes() != content:
                            raise ValueError('Conflicting preserved guide; original installation unchanged.')
                        kept.write_bytes(content)
                    p.unlink()
            # Locked dependencies are a complete set, never an overlay of versions.
            deps = stage / 'app/node_modules'
            if deps.is_symlink():
                raise ValueError('Symlink dependency root refused.')
            if deps.exists():
                shutil.rmtree(deps)
            guide_file = incoming / 'app/skill-migration.json'
            guide_hashes = json.loads(guide_file.read_text()) if guide_file.exists() else {}
            for item in entries:
                name = item['path']
                target = safe_target(stage, name)
                if name == 'identity/augment.md' and target.exists():
                    from identity_migration import migrate_identity
                    before_identity = target.read_bytes()
                    migrated = migrate_identity(before_identity, (incoming / name).read_bytes())
                    if migrated != before_identity:
                        target.write_bytes(migrated)
                    continue
                if name.startswith(PROTECTED) and target.exists():
                    if name not in guide_hashes or hashlib.sha256(target.read_bytes()).hexdigest() != guide_hashes[name]:
                        continue
                target.parent.mkdir(parents=True, exist_ok=True)
                if name == 'config/webui.toml' and not target.exists():
                    # Omission used to require login; only fresh installs get
                    # the new no-login stock default. Existing files win above.
                    target.write_text('# Retain historical login requirement on update.\nrequire_password = true\n')
                    target.chmod(0o600)
                    continue
                shutil.copy2(incoming / name, target)
            shutil.copy2(incoming / SHIPPED, safe_target(stage, SHIPPED))
            env = dict(os.environ, AUGMENT_PREPARE_ONLY='1', AUGMENT_INSTALL_WORKER='1')
            env.pop('AUGMENT_DATA_DIR', None)
            subprocess.run(['bash', str(stage / 'app/install.sh')], env=env, check=True)
            node = stage / 'app/node-runtime/bin/node'
            if not node.exists():
                node = shutil.which('node')
                if not node: raise ValueError('Validated Node runtime unavailable for skill migration.')
            subprocess.run([str(node), '--input-type=module', '-e', "import {migrateCustomSkills} from './app/custom-skills.ts';import {configText} from './app/config-text.ts';import {parse} from './app/dependencies/toml.ts';import {readFileSync,writeFileSync} from 'node:fs';migrateCustomSkills('./skills',process.argv[1]);const f='./config/augment.toml',s=readFileSync(f,'utf8');writeFileSync(f,configText(s,parse(s)));", str(root / SHIPPED)], cwd=stage, env=env, check=True)
            info = stage.stat()
            o['dev'], o['ino'] = info.st_dev, info.st_ino
            (stage / MARKER).write_text(json.dumps(o, indent=2) + '\n')
            # All fallible dependency/code preparation finished; recheck admission
            # immediately before one atomic exchange. No external registration edit.
            ownership(root)
            quiescent(root, o)
            if snapshot(root) != before:
                raise ValueError('Installation changed during update preparation; retry with all consumers stopped.')
            record.update(phase='prepared', candidate=identity(stage), candidateFingerprint=fingerprint(stage))
            checkpoint()
            blocked = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGINT, signal.SIGTERM, signal.SIGHUP})
            try:
                exchange(root, stage)
                swapped = True
            finally:
                signal.pthread_sigmask(signal.SIG_SETMASK, blocked)
            ownership(root)
            subprocess.run([o['launcher'], '--help'], env={k: v for k, v in os.environ.items() if k != 'AUGMENT_DATA_DIR'}, check=True, timeout=30)
            # Both roots remain available until readback succeeds. A handled
            # error/signal rolls back by the same atomic exchange.
            record['phase'] = 'committed'
            checkpoint()
            committed = True
        finally:
            restorable = not swapped or committed
            try:
                if swapped and not committed:
                    try:
                        exchange(root, stage)
                        restorable = True
                        record['phase'] = 'rolled-back'
                        checkpoint()
                    except BaseException:
                        print('Rollback/recovery checkpoint could not finish. Both complete copies retained at ' + str(root) + ' and ' + str(stage) + '. Rerun the same installer to recover; do not move directories or edit launcher/service arguments.', file=sys.stderr)
                        raise
                # Journal failure must not prevent restoration of a known-good
                # root's service. Keep the old durable record for ordinary retry.
                if not swapped:
                    record['phase'] = 'rolled-back'
                    checkpoint()
            finally:
                if restorable:
                    lifecycle.restore()
            shutil.rmtree(work)
            journal.unlink()
        print('Augment updated. Settings, identity, databases, credentials and service state preserved. Configuration was not run.')
    finally:
        os.close(fd)


def interrupted(signum, frame):
    raise InterruptedError('Update interrupted; restoring the pre-update installation.')


if __name__ == '__main__':
    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, interrupted)
    try:
        update(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception as error:
        print('Update stopped: ' + str(error), file=sys.stderr)
        sys.exit(1)
