#!/usr/bin/env python3
"""Same-machine whole-installation recovery. Only the JSON result is public.

The CLI uses stable-window live capture: no terminal suspension, no automatic
retry, and no publication if source metadata changes during the complete copy.
SQLite read transactions and its snapshot API retain committed WAL contents.
The legacy frozen-engine protocol retains its bounded guardian for compatibility;
even SIGKILL resumes the exact stopped PID/start-time pairs. Neither is a sandbox.
"""
import contextlib
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from update_processes import consumers, start_time

MANIFEST = '.augment-backup-manifest.json'
BUSY = 'Backup is already in progress or too new. Wait 60 seconds and try again.'
PROGRESS = False
PROGRESS_DOCK = False
LAST_ACTIVITY = 0


def progress(message, activity=False):
    """Runtime-owned real phases/counts; never invent percentages or expose data."""
    global LAST_ACTIVITY
    if not PROGRESS: return
    now = time.monotonic()
    if activity and now - LAST_ACTIVITY < 1: return
    LAST_ACTIVITY = now
    text = re.sub(r'[\x00-\x1f\x7f-\x9f]', ' ', 'Backup: ' + message)
    if PROGRESS_DOCK and os.isatty(2):
        columns, rows = os.get_terminal_size(2)
        if rows >= 8:
            # The dock's reserved activity row, while its JS writer waits.
            # Save/restore composer cursor; no terminal mode/pgrp changes.
            sys.stderr.write('\x1b7' + f'\x1b[{rows-5};1H\x1b[2K' + text[:max(1,columns-1)] + '\x1b8')
            sys.stderr.flush(); return
    print(text, file=sys.stderr, flush=True)
# These are coordination endpoints, not owner data. Other temp files are retained.
RUNTIME = {'app/temp/skill-review-lock.db', 'app/temp/a2a-service-lock.db',
           'app/temp/background-lock.db', 'app/temp/background-work-lock.db',
           'app/temp/a2a-sessions.db', 'memory/webui/owner-lock.db'}


def inside(root, path):
    return path == root or root in path.parents


def private(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.resolve() != path or path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
        raise ValueError('Recovery directory must be owner-only and must not traverse links.')


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
            progress('verifying file hashes; still working...', True)
    return h.hexdigest()


def fsync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try: os.fsync(fd)
    finally: os.close(fd)


def json_write(path, value):
    with path.open('x', encoding='utf8') as f:
        json.dump(value, f, indent=2); f.write('\n'); f.flush(); os.fsync(f.fileno())


def atomic_json(path, value):
    temporary = path.with_name('.' + path.name + '.' + os.urandom(12).hex() + '.tmp')
    try:
        json_write(temporary, value)
        os.replace(temporary, path)
        fsync_directory(path.parent)
    finally: temporary.unlink(missing_ok=True)


def sync_tree(root):
    for folder, directories, files in os.walk(root, topdown=False, followlinks=False):
        for name in files:
            p=Path(folder)/name
            if not p.is_symlink():
                with p.open('rb') as f:os.fsync(f.fileno())
                progress('syncing verified backup files; still working...', True)
        fsync_directory(folder)


@contextlib.contextmanager
def admission(root, cooldown=False):
    # Same stable inode as the normal updater. Outside the exchanged tree.
    cache = Path(os.environ['HOME']).resolve() / '.cache/augment-bootstrap'
    private(cache)
    fd = os.open(cache, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    record = cache / 'updating.json'
    recent = cache / ('backup-' + hashlib.sha256(os.fsencode(root)).hexdigest() + '.json')
    try:
        try: fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise ValueError(BUSY) from None
        if record.exists():
            try:
                owner = json.loads(record.read_text())
                if start_time(Path('/proc') / str(owner['pid'])) == owner['start']:
                    raise ValueError(BUSY)
            except FileNotFoundError: pass
        if cooldown and recent.exists() and time.time() - json.loads(recent.read_text())['time'] < 60:
            raise ValueError(BUSY)
        if record.is_symlink() or recent.is_symlink(): raise ValueError('Unsafe recovery admission.')
        atomic_json(record, dict(root=str(root), pid=os.getpid(), start=start_time(Path('/proc/self')), operation='backup' if cooldown else 'recovery'))
        if cooldown:
            atomic_json(recent, dict(time=time.time()))
        yield
    finally:
        # Only remove this worker's own admission; a busy loser must not unlock it.
        try:
            if json.loads(record.read_text()).get('pid') == os.getpid(): record.unlink()
        except (FileNotFoundError, ValueError): pass
        os.close(fd)


GUARDIAN = r'''
import os,sys,json,signal
from pathlib import Path
owned=[]
try:
 for line in sys.stdin:
  pid,start=json.loads(line);p=Path('/proc')/str(pid)
  fd=os.pidfd_open(pid)
  if (p/'stat').read_text().split(') ',1)[1].split()[19]!=start:
   os.close(fd);raise RuntimeError('PID changed')
  owned.append(fd)
  signal.pidfd_send_signal(fd,signal.SIGSTOP)
  print('stopped',flush=True)
finally:
 for fd in owned:
  try:signal.pidfd_send_signal(fd,signal.SIGCONT)
  except ProcessLookupError:pass
  os.close(fd)
'''


@contextlib.contextmanager
def frozen(root, requester, quiescent=False):
    """The synchronous Node caller waits without JS writes, never SIGSTOP on a tty.
    Other terminal-bound harnesses must close normally; suspending them would let
    their shells reclaim the terminal too. Descendants of our waiting caller can
    pause safely: the foreground job's direct child stays alive and runnable.
    """
    if quiescent and requester != os.getppid():
        raise ValueError('Quiescent requester must be the synchronous calling process.')
    guardian = subprocess.Popen([sys.executable, '-c', GUARDIAN], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                cwd='/', start_new_session=True)
    stopped = {}
    exempt = {os.getpid(), guardian.pid}
    if quiescent:
        exempt.add(requester)
    try:
        for _ in range(12):
            found = consumers(root)
            if requester and requester not in found:
                requested = Path('/proc') / str(requester)
                if requested.stat().st_uid != os.getuid(): raise ValueError('Requesting process belongs to another account.')
                found[requester] = dict(start=start_time(requested), args=[], reasons=['requester'])
            # Include descendants (e.g. a shell with cwd outside the installation).
            changed = True
            while changed:
                changed = False
                for p in Path('/proc').iterdir():
                    if not p.name.isdigit() or int(p.name) in found or int(p.name) in exempt: continue
                    try:
                        fields = (p / 'stat').read_text().split(') ', 1)[1].split()
                        if int(fields[1]) in found:
                            found[int(p.name)] = dict(start=fields[19], args=[], reasons=['child'])
                            changed = True
                    except (FileNotFoundError, ProcessLookupError): pass
            for pid, info in found.items():
                if pid in exempt or pid in stopped: continue
                # Only registered harnesses, their children and our requesting CLI.
                receipt = Path(os.environ['HOME']) / '.cache/augment-bootstrap/consumers' / (str(pid) + '.json')
                try: registered = json.loads(receipt.read_text()) == dict(root=str(root), pid=pid, start=info['start'])
                except (OSError, ValueError): registered = False
                args = info.get('args', [])
                runtime = any(a in (str(root / 'app/cli.ts'), str(root / 'app/backup.py')) for a in args)
                ancestor = pid
                descendant = False
                while ancestor > 1:
                    try: ancestor = int((Path('/proc') / str(ancestor) / 'stat').read_text().split(') ', 1)[1].split()[1])
                    except FileNotFoundError: break
                    if ancestor == requester or ancestor in stopped:
                        descendant = True; break
                if not (registered or runtime or pid == requester or descendant):
                    raise ValueError('Unknown installation writer; close it normally before recovery (PID ' + str(pid) + ').')
                p = Path('/proc') / str(pid)
                try:
                    fields = (p / 'stat').read_text().split(') ', 1)[1].split()
                    caller_tty = ((Path('/proc') / str(requester) / 'stat').read_text().split(') ', 1)[1].split()[4]
                                  if quiescent else '0')
                    safe_caller_child = quiescent and descendant and fields[2] == str(os.getpgid(requester)) and fields[4] == caller_tty
                    if int(fields[4]) and not safe_caller_child:
                        raise ValueError('Another terminal is using Augment; close it normally before backup (PID ' + str(pid) + '). No terminal process was suspended.')
                    if (p / 'stat').read_text().split(') ', 1)[1].split()[0] in ('T', 't'):
                        raise ValueError('A target consumer was already stopped; resume it normally first.')
                    guardian.stdin.write(json.dumps([pid, info['start']]) + '\n'); guardian.stdin.flush()
                    if guardian.stdout.readline().strip() != 'stopped': raise ValueError('Cannot pause installation writer.')
                    stopped[pid] = info['start']
                except FileNotFoundError: continue
            time.sleep(.02)
            if all(pid in stopped or pid in exempt for pid in consumers(root)): break
        else: raise ValueError('Installation writers did not settle; no backup published.')
        yield
    finally:
        guardian.stdin.close()
        guardian.wait(timeout=10)
        guardian.stdout.close()


def entries(root):
    result = []
    def walk(folder):
        for p in sorted(folder.iterdir()):
            name = p.relative_to(root).as_posix()
            if name in ('backup', MANIFEST, 'app/temp/command-jobs') or any(name == lock + suffix for lock in RUNTIME for suffix in ('', '-wal', '-shm', '-journal')): continue
            s = p.lstat()
            if stat.S_ISSOCK(s.st_mode): continue
            if stat.S_ISDIR(s.st_mode):
                result.append((name, 'directory', s)); walk(p)
            elif stat.S_ISREG(s.st_mode): result.append((name, 'file', s))
            elif stat.S_ISLNK(s.st_mode): result.append((name, 'symlink', s))
            else: raise ValueError('Unsupported special file; no backup published: ' + name)
    walk(root)
    return result


def inventory(root):
    result = []
    for name, kind, s in entries(root):
        row = dict(path=name, kind=kind, mode=stat.S_IMODE(s.st_mode))
        if kind == 'file': row.update(size=s.st_size, sha256=digest(root / name))
        if kind == 'symlink': row['target'] = os.readlink(root / name)
        result.append(row)
    return result


def sqlite_snapshot(source, target, reader=None):
    deadline = time.monotonic() + 5
    def progress(status, remaining, total):
        if time.monotonic() > deadline: raise ValueError('SQLite snapshot is busy; no backup published.')
    connection = contextlib.nullcontext(reader) if reader is not None else contextlib.closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True, timeout=1))
    with connection as db:
        with contextlib.closing(sqlite3.connect(target)) as out:
            db.backup(out, pages=1024, progress=progress, sleep=.02)
            if out.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise ValueError('SQLite integrity check failed; no backup published.')
            out.execute('PRAGMA journal_mode=DELETE')


def capture(root, stage, readers=None):
    listing = entries(root)
    databases = set()
    for name, kind, _ in listing:
        if kind == 'file':
            with (root / name).open('rb') as f:
                if f.read(16) == b'SQLite format 3\x00': databases.add(name)
    external = []
    for index, (name, kind, s) in enumerate(listing, 1):
        src, dst = root / name, stage / name
        if any(name == db + suffix for db in databases for suffix in ('-wal', '-shm', '-journal')): continue
        if kind == 'directory': dst.mkdir(mode=0o700)
        elif kind == 'symlink':
            target = os.readlink(src); os.symlink(target, dst)
            if not inside(root, (src.parent / target).resolve()): external.append(name)
        else:
            if name in databases: sqlite_snapshot(src, dst, (readers or {}).get(name))
            else: shutil.copyfile(src, dst, follow_symlinks=False)
            os.chmod(dst, stat.S_IMODE(s.st_mode) & 0o777)
            with dst.open('rb') as f: os.fsync(f.fileno())
        progress(f'copying installation entries: {index} / {len(listing)} processed', True)
    for name, kind, s in reversed(listing):
        if kind == 'directory': os.chmod(stage / name, stat.S_IMODE(s.st_mode) & 0o777)
    return external


def validate(folder):
    if folder.is_symlink() or folder.resolve() != folder or not folder.is_dir(): raise ValueError('Backup folder must not traverse links.')
    file = folder / MANIFEST
    if file.is_symlink() or not file.is_file() or file.stat().st_size > 32 * 1024 * 1024: raise ValueError('Missing or unsafe backup manifest.')
    m = json.loads(file.read_text())
    if m.get('version') != 1 or m.get('format') != 'augment-whole-installation' or not isinstance(m.get('entries'), list): raise ValueError('Unsupported backup manifest.')
    paths = set()
    for row in m['entries']:
        name = row.get('path'); p = PurePosixPath(name) if isinstance(name, str) else PurePosixPath('/')
        if p.is_absolute() or not p.parts or '..' in p.parts or str(p) != name or p.parts[0] == 'backup' or name == MANIFEST or name in paths: raise ValueError('Unsafe or duplicate backup path.')
        paths.add(name)
        if row.get('kind') not in ('file', 'directory', 'symlink') or type(row.get('mode')) is not int or not 0 <= row['mode'] <= 0o777: raise ValueError('Unsafe backup entry.')
        for ancestor in p.parents:
            if str(ancestor) != '.' and (folder / str(ancestor)).is_symlink(): raise ValueError('Backup path traverses a link.')
    if inventory(folder) != m['entries']: raise ValueError('Backup hash/layout verification failed.')
    required = ['app/cli.ts', 'config/augment.toml', 'identity/augment.md']
    if any(not (folder / name).is_file() or (folder / name).is_symlink() for name in required): raise ValueError('Backup is not a complete runnable Augment installation.')
    return m


def source_stamp(root):
    # Include directory membership and SQLite main/sidecar metadata. ctime catches
    # in-place changes even when a writer restores size/mtime or original bytes.
    listing = [('.', 'directory', root.stat()), *entries(root)]
    return [(name, kind, s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
            for name, kind, s in listing]


def capture_live(root, stage):
    """Never suspend an open terminal. Publish only a demonstrably stable capture.

    A concurrent mutation refuses this attempt, without retries or false success.
    Once copied, verification is of the immutable stage; conversation can continue.
    """
    # Initialize read-only connections/sidecars before measuring, but do not retain
    # a backup snapshot yet. An implicit metadata read completes before the guard;
    # keeping connections open avoids sidecar creation/removal at snapshot pinning.
    # immutable=1 would incorrectly ignore committed WAL data.
    with contextlib.ExitStack() as stack:
        readers = {}
        for name, kind, _ in entries(root):
            if kind != 'file': continue
            source = root / name
            with source.open('rb') as file:
                if file.read(16) != b'SQLite format 3\x00': continue
            db = stack.enter_context(contextlib.closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True, timeout=1)))
            db.execute('SELECT name FROM sqlite_schema LIMIT 1').fetchall()
            readers[name] = db
        before = source_stamp(root)
        # The stability window includes acquisition of every retained read snapshot,
        # not just copying: a commit between pinning and the baseline could otherwise
        # publish an old database beside new files while both metadata stamps agree.
        for db in readers.values():
            db.execute('BEGIN'); db.execute('SELECT name FROM sqlite_schema LIMIT 1').fetchall()
        external = capture(root, stage, readers)
        if source_stamp(root) != before:
            raise ValueError('Installation changed during snapshot capture; no backup published. Inspect active work and choose a quiet capture window; do not retry automatically.')
        return external


def backup(root, destination, requester, quiescent=False, live=False):
    parent = Path(destination).expanduser().absolute() if destination else root / 'backup'
    if parent.resolve() != parent: raise ValueError('Backup destination must not traverse symlinks.')
    if inside(root, parent) and parent != root / 'backup': raise ValueError('Only the default backup/ collection may be inside Augment. Omit location to use it; do not choose a workspace subfolder. An explicit location must be a parent directory outside Augment permitted by the selected access level.')
    if (root / MANIFEST).exists(): raise ValueError('Reserved backup manifest path already exists in installation.')
    with admission(root, True):
        parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if parent.resolve() != parent or not parent.is_dir(): raise ValueError('Unsafe backup parent directory.')
        # Identity is data, never a shell fragment or an absolute path component.
        name = re.sub(r'[^A-Za-z0-9_-]+', '-', AGENT_NAME).strip('-_')[:64] or 'Augment'
        final = parent / (name + datetime.datetime.now().strftime('-%Y%m%d-%H%M'))
        if final.exists() or final.is_symlink(): raise ValueError(BUSY)
        stage = Path(tempfile.mkdtemp(prefix='.augment-backup-', dir=parent))
        try:
            progress('destination ' + str(final))
            if live:
                progress('capturing installation without stopping chat; concurrent mutations will refuse publication')
                external = capture_live(root, stage)
            else:
                progress('preparing a consistent snapshot; pausing background writers')
                with frozen(root, requester, quiescent):
                    external = capture(root, stage)
            progress('snapshot captured; verifying copied files and SQLite snapshots')
            stamp = stage / 'app/build-info.json'
            manifest = dict(version=1, format='augment-whole-installation', sourceRoot=str(root),
                            created=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                            build=json.loads(stamp.read_text()) if stamp.exists() else None,
                            externalLinks=external, entries=inventory(stage))
            json_write(stage / MANIFEST, manifest)
            validate(stage)
            progress('verification passed; syncing and publishing the backup')
            sync_tree(stage)
            registry = root / 'private/backup-locations.json'
            private(registry.parent)
            if registry.is_symlink(): raise ValueError('Unsafe private backup registry.')
            locations = json.loads(registry.read_text()) if registry.exists() else []
            if str(final) not in locations: locations.append(str(final))
            atomic_json(registry, locations)
            # renameat2 NOREPLACE: do not silently replace even an empty directory.
            rename_no_replace(stage, final)
            fsync_directory(parent)
            return dict(ok=True, path=str(final), externalLinks=external,
                        message='Whole Augment installation backed up. External symlink targets were not copied.')
        finally:
            if stage.exists(): shutil.rmtree(stage)


def rename_no_replace(a, b):
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(-100, os.fsencode(a), -100, os.fsencode(b), 1):
        code = ctypes.get_errno()
        if code == 17: raise ValueError(BUSY)
        raise OSError(code, os.strerror(code))


def repair_collection(root):
    """Finish only our exact interrupted post-exchange collection handoff.
    Before exchange the live backup directory never moves. After exchange its
    replacement link points into the retained old root, so the original source
    path stays readable continuously. Exchange the directory back into place.
    """
    link = root / 'backup'
    if not link.is_symlink(): return
    target = Path(os.readlink(link))
    work = target.parent.parent
    if (not target.is_absolute() or target.name != 'backup' or target.parent.name != 'product'
            or work.parent != root.parent or not work.name.startswith('.augment-restore-')
            or work.resolve() != work or work.stat().st_uid != os.getuid()
            or work.stat().st_mode & 0o077 or target.is_symlink() or not target.is_dir()):
        raise ValueError('Unsafe backup collection link; no automatic recovery performed.')
    from update import exchange
    exchange(link, target)
    target.unlink()  # The former link now occupies the old-root backup path.
    fsync_directory(root)


def restore(root, source, confirmed):
    folder = Path(source).expanduser().absolute()
    validate(folder)  # Always before confirmation and before changing anything.
    if not confirmed: return dict(ok=True, confirmationRequired=True, path=str(folder), message='Restore replaces this entire Augment installation. Current installation is kept as rollback. Start a fresh chat afterward. Confirm with the owner using augment restore <path>.')
    with admission(root):
        repair_collection(root)
        # Restore is CLI-only: the requesting CLI is replaced by this engine via exec.
        # No in-process agent can confirm destruction or keep stale open handles.
        from update_processes import Lifecycle
        marker = root / '.augment-installation.json'
        from update import ownership
        owner = ownership(root) if marker.exists() else dict(services=[])
        lifecycle = Lifecycle(root, owner)
        work = Path(tempfile.mkdtemp(prefix='.augment-restore-', dir=root.parent))
        stage, rollback = work / 'product', work / 'rollback'
        stage.mkdir(mode=0o700)
        moved = False
        success = False
        try:
            for row in validate(folder)['entries']:
                src, dst = folder / row['path'], stage / row['path']
                if row['kind'] == 'directory': dst.mkdir(mode=0o700)
                elif row['kind'] == 'symlink': os.symlink(row['target'], dst)
                else:
                    shutil.copyfile(src, dst, follow_symlinks=False)
                    os.chmod(dst, row['mode'])
                    with dst.open('rb') as f: os.fsync(f.fileno())
            for row in reversed(validate(folder)['entries']):
                if row['kind'] == 'directory': os.chmod(stage / row['path'], row['mode'])
            if inventory(stage) != validate(folder)['entries']: raise ValueError('Staged restore verification failed.')
            # Registration is machine-local, not restored from a historical backup.
            if marker.exists():
                owner.update(dev=stage.stat().st_dev, ino=stage.stat().st_ino)
                (stage / marker.name).write_text(json.dumps(owner) + '\n'); os.chmod(stage / marker.name, 0o600)
            registry=root/'private/backup-locations.json'
            if registry.exists():
                private(stage/'private')
                shutil.copyfile(registry,stage/'private/backup-locations.json');os.chmod(stage/'private/backup-locations.json',0o600)
            sync_tree(stage)
            lifecycle.stop()
            lifecycle.quiescent()
            collection = (root / 'backup').exists()
            if collection:
                if (root / 'backup').is_symlink(): raise ValueError('Unsafe backup collection.')
                # Self-referential while staged; becomes an exact old-root link
                # at the same instant root is exchanged. No unreadable gap.
                (stage / 'backup').symlink_to(stage / 'backup', target_is_directory=True)
                fsync_directory(stage)
            from update import exchange
            exchange(root, stage); moved = True
            lifecycle.running = []
            if collection: repair_collection(root)
            # Root is always runnable even if interrupted between exchange and
            # this cosmetic rollback rename. The former root stays at product.
            os.rename(stage, rollback)
            fsync_directory(root.parent)
            success = True
            # Leave services stopped; no activation of recovered code or replay.
            lifecycle.running = []
            return dict(ok=True, rollback=str(rollback), path=str(root), freshChatRequired=True,
                        message='Restored Augment code and belongings. Services remain stopped. Open a fresh chat; no unfinished work was replayed.')
        finally:
            # On failure before replacement restore the original service state.
            lifecycle.restore()
            if not success and not moved: shutil.rmtree(work)


def main():
    global AGENT_NAME, PROGRESS, PROGRESS_DOCK
    os.umask(0o077)
    request = (dict(operation='restore', root=sys.argv[2], location=sys.argv[3])
               if sys.argv[1:2] == ['--restore'] else json.loads(sys.stdin.readline()))
    AGENT_NAME = request.get('name', 'Augment')
    PROGRESS = request.get('progress') is True
    PROGRESS_DOCK = request.get('progressDock') is True
    root = Path(request['root']).absolute()
    if root.resolve() != root or not root.is_dir() or root.stat().st_uid != os.getuid(): raise ValueError('Unsafe Augment installation root.')
    if request.get('requester', 0) not in (0, os.getppid()): raise ValueError('Recovery requester is not the calling process.')
    if (root / 'backup').is_symlink():
        with admission(root): repair_collection(root)
    if request['operation'] == 'backup': result = backup(root, request.get('location'), request.get('requester', 0), request.get('quiescent', False), request.get('live', False))
    elif request['operation'] == 'validate': result = restore(root, request['location'], False)
    elif request['operation'] == 'restore': result = restore(root, request['location'], True)
    else: raise ValueError('Unknown recovery operation.')
    print(json.dumps(result), flush=True)


if __name__ == '__main__':
    def interrupted(signum, frame): raise ValueError('Backup/recovery interrupted; no success was reported.')
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try: main()
    except Exception as error:
        # Paths are operational metadata. Never print file contents, SQL or keys.
        print(json.dumps(dict(ok=False, error=str(error))), flush=True); sys.exit(1)
