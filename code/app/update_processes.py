"""Installation-scoped graceful update lifecycle. No name-based kills."""
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import time

WAIT_SECONDS = 60


def start_time(proc):
    return (proc / 'stat').read_text().split(') ', 1)[1].split()[19]


def shell_kind(proc, args, executable):
    """Recognize a system shell, and only bare terminal navigation as idle.

    A name alone is not evidence: use the actual executable and terminal input.
    Scripts, -c commands, installation arguments and target file handles are
    still consumers. No process is ever signalled on this exemption's behalf.
    """
    shells = {os.path.realpath('/' + directory + '/' + name)
              for directory in ('bin', 'usr/bin')
              for name in ('bash', 'sh', 'dash', 'zsh', 'ksh', 'fish')}
    if executable not in shells:
        return False, False
    options = {'-i', '-l', '-il', '-li', '--login', '--noprofile', '--norc', '--no-config'}
    try:
        terminal = os.readlink(proc / 'fd/0').startswith('/dev/pts/')
    except FileNotFoundError:
        terminal = False
    return True, terminal and all(os.fsdecode(a) in options for a in args[1:] if a)


def consumers(root):
    found = {}
    prefix = str(root)
    for proc in Path('/proc').iterdir():
        if not proc.name.isdigit() or int(proc.name) == os.getpid():
            continue
        args = []
        try:
            args = (proc / 'cmdline').read_bytes().split(b'\0')
            if not any(args):
                continue
            match = any(a == os.fsencode(prefix) or a.startswith(os.fsencode(prefix + '/')) for a in args)
            if proc.stat().st_uid != os.getuid():
                if match:
                    raise ValueError('Target consumer belongs to another UID: ' + proc.name)
                continue
            reasons = ['installation argument'] if match else []
            executable = os.readlink(proc / 'exe')
            for path in [proc / 'cwd', proc / 'exe', *list((proc / 'fd').iterdir())]:
                try:
                    target = os.readlink(path)
                    if target == prefix or target.startswith(prefix + '/'):
                        reasons.append('working directory' if path.name == 'cwd' else 'executable' if path.name == 'exe' else 'open target file')
                except FileNotFoundError:
                    pass
            if reasons:
                shell, navigation = shell_kind(proc, args, executable)
                if navigation and set(reasons) == {'working directory'}:
                    continue
                found[int(proc.name)] = dict(start=start_time(proc), args=[os.fsdecode(a) for a in args if a], cgroup=(proc / 'cgroup').read_text(), shell=shell, reasons=sorted(set(reasons)))
        except (FileNotFoundError, ProcessLookupError):
            continue
        except PermissionError as error:
            executable = Path(os.fsdecode(args[0])).name if args and args[0] else ''
            if not executable or executable in ('node', 'nodejs', 'python', 'python3', 'bash', 'sh', 'augment'):
                raise ValueError('Cannot verify runtime ownership: ' + proc.name) from error
    return found


def manager(*args):
    result = subprocess.run(['systemctl', '--user', '--no-pager', *args], capture_output=True, text=True, timeout=30, check=True)
    return dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)


class Lifecycle:
    def __init__(self, root, owner):
        self.root, self.owner = root, owner
        self.running = []
        self.overrides = []
        self.admission = root.parent / '.cache/augment-bootstrap/updating.json'
        self.checkpoint = lambda: None
        self.recovery_owner = None

    def recovery_plan(self):
        """Validate the whole recovery before changing roots or registrations."""
        if self.admission.is_symlink(): raise ValueError('Unsafe update admission path.')
        if self.admission.exists():
            admission = json.loads(self.admission.read_text())
            if admission.get('root') != str(self.root):
                raise ValueError('Update admission belongs to another installation.')
            proc = Path('/proc') / str(admission.get('pid'))
            try:
                if start_time(proc) == admission.get('start') and admission != self.recovery_owner:
                    raise ValueError('A maintenance operation is still running; recovery did not stop it.')
            except FileNotFoundError:
                pass
        services = dict(self.services())  # Revalidate exact native registrations.
        if len(set(self.running)) != len(self.running) or any(unit not in services for unit in self.running):
            raise ValueError('Invalid interrupted-update service record.')
        runtime = Path(os.environ.get('XDG_RUNTIME_DIR', '/run/user/' + str(os.getuid())))
        expected = '[Service]\nKillMode=process\nSendSIGKILL=no\nTimeoutStopSec=infinity\n'
        for unit, override in self.overrides:
            allowed = runtime / 'systemd/user' / (unit + '.d') / '90-augment-update.conf'
            if unit not in self.running or override != allowed or override.parent.resolve() != override.parent:
                raise ValueError('Unsafe interrupted-update service override; retained.')
            if os.path.lexists(override) and (override.is_symlink() or not override.is_file() or override.stat().st_uid != os.getuid() or override.read_text() != expected):
                raise ValueError('Interrupted-update service override changed; retained.')
        if set(unit for unit, _ in self.overrides) != set(self.running):
            raise ValueError('Incomplete interrupted-update service record.')
        # Do not remove the safe override while a stop is still draining.
        if any(services[unit]['ActiveState'] not in ('active', 'inactive', 'failed') for unit in self.running):
            raise ValueError('Interrupted-update service is still draining; retry after it closes normally.')
        return services

    def recover(self):
        """Restore journaled service intent without stopping a new owner session."""
        services = self.recovery_plan()
        self.admission.unlink(missing_ok=True)
        for unit, override in self.overrides:
            override.unlink(missing_ok=True)
            manager('daemon-reload')
            if services[unit]['ActiveState'] != 'active':
                print('Restarting previously running ' + unit + '...', flush=True)
                manager('start', unit)
                if manager('show', '--property=ActiveState', unit).get('ActiveState') != 'active':
                    raise ValueError('Service restoration not active: ' + unit)
        if self.admission.is_symlink(): raise ValueError('Unsafe update admission path.')
        self.admission.unlink(missing_ok=True)

    def services(self):
        result = []
        for service in self.owner['services']:
            path = Path(service['path'])
            allowed = Path(os.environ.get('XDG_CONFIG_HOME', str(self.root.parent / '.config'))) / 'systemd/user/augment.service'
            if path != allowed or path.parent.resolve() != path.parent or path.is_symlink() or not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != service['sha256']:
                raise ValueError('Service ownership changed; no update performed.')
            state = manager('show', '--property=FragmentPath', '--property=Transient', '--property=ActiveState', '--property=ExecStart', '--property=ControlGroup', 'augment.service')
            if state.get('FragmentPath') != str(path) or state.get('Transient') != 'no' or str(self.root / 'app/cli.ts') not in state.get('ExecStart', ''):
                raise ValueError('Cannot establish target service executable ownership.')
            if state.get('ActiveState') not in ('active', 'inactive', 'failed'):
                raise ValueError('Service is transitioning; retry when stable.')
            result.append(('augment.service', state))
        return result

    def stop(self):
        services = self.services()
        processes = consumers(self.root)
        cooperative_pids = set()
        for pid, info in processes.items():
            receipt = self.admission.parent / 'consumers' / (str(pid) + '.json')
            try:
                record = json.loads(receipt.read_text())
                if not receipt.is_symlink() and receipt.stat().st_uid == os.getuid() and record == dict(root=str(self.root), pid=pid, start=info['start']):
                    cooperative_pids.add(pid)
            except (OSError, ValueError):
                pass
        def ancestor(pid):
            seen = set()
            while pid not in seen and pid > 1:
                seen.add(pid)
                try:
                    pid = int((Path('/proc') / str(pid) / 'stat').read_text().split(') ', 1)[1].split()[1])
                except FileNotFoundError:
                    return False
                if pid in cooperative_pids:
                    return True
            return False
        # Preflight every actual consumer before stopping anything. A bare terminal
        # navigation shell is excluded, never signalled; open file owners remain.
        for pid, info in processes.items():
            receipt = self.admission.parent / 'consumers' / (str(pid) + '.json')
            try:
                record = json.loads(receipt.read_text())
                cooperative = not receipt.is_symlink() and receipt.stat().st_uid == os.getuid() and record == dict(root=str(self.root), pid=pid, start=info['start'])
            except (OSError, ValueError):
                cooperative = False
            # Legacy idle daemon has an existing cooperative close path. Do not
            # use it when its old force-killing supervisor has an active child.
            legacy_idle = info['args'][1:] == [str(self.root / 'app/cli.ts'), 'daemon'] and len(processes) == 1
            if not cooperative and not legacy_idle and not ancestor(pid):
                reason = ', '.join(info.get('reasons', ['target reference']))
                if info.get('shell'):
                    advice = 'This shell has an open target file or active installation command; finish/close that work normally and change directory outside the installation before retrying. Do not kill the shell or SSH session.'
                else:
                    advice = 'This older/unknown runtime or file-owning process must be closed normally once.'
                raise ValueError(f'Cannot gracefully close target consumer PID {pid} ({reason}); {advice} No process was stopped; no forced kill was used.')
            owned_units = [unit for unit, state in services if state.get('ControlGroup') and state['ControlGroup'] in info['cgroup']]
            if any(line.rsplit('/', 1)[-1].endswith('.service') for line in info['cgroup'].splitlines()) and not owned_units:
                raise ValueError(f'Consumer PID {pid} has an unverified owning service; no process stopped.')
        if self.admission.is_symlink():
            raise ValueError('Unsafe update admission path.')
        # Never truncate the live admission record: interrupted/full-disk writes
        # must not leave malformed JSON blocking otherwise runnable CLI launches.
        temporary = self.admission.with_name('.updating.' + os.urandom(12).hex() + '.tmp')
        try:
            with temporary.open('x') as f:
                os.chmod(temporary, 0o600)
                json.dump(dict(root=str(self.root), pid=os.getpid(), start=start_time(Path('/proc/self'))), f)
                f.flush(); os.fsync(f.fileno())
            os.replace(temporary, self.admission)
        finally: temporary.unlink(missing_ok=True)
        print('Stopping Augment for update (waiting for current work and saved conversations)...', flush=True)
        for unit, state in services:
            if state['ActiveState'] != 'active':
                continue
            runtime = Path(os.environ.get('XDG_RUNTIME_DIR', '/run/user/' + str(os.getuid())))
            if runtime.resolve() != runtime or not runtime.is_dir() or runtime.stat().st_uid != os.getuid():
                raise ValueError('Cannot safely protect service shutdown: invalid user runtime directory.')
            directory = runtime / 'systemd/user' / (unit + '.d')
            directory.mkdir(parents=True, exist_ok=True)
            if directory.resolve() != directory or directory.stat().st_uid != os.getuid():
                raise ValueError('Unsafe runtime service override directory.')
            override = directory / '90-augment-update.conf'
            if override.exists() or override.is_symlink():
                raise ValueError('Existing update shutdown override requires review: ' + str(override))
            # Persist intent before any override/stop mutation so hard death at
            # either boundary can restore the exact previously active service.
            self.overrides.append((unit, override))
            self.checkpoint()
            temporary = override.with_name('.augment-shutdown-' + os.urandom(12).hex() + '.tmp')
            try:
                with temporary.open('x') as f:
                    os.chmod(temporary, 0o600)
                    f.write('[Service]\nKillMode=process\nSendSIGKILL=no\nTimeoutStopSec=infinity\n')
                    f.flush(); os.fsync(f.fileno())
                # Publish complete bytes without replacing a race winner.
                os.link(temporary, override, follow_symlinks=False)
            finally:
                temporary.unlink(missing_ok=True)
            manager('daemon-reload')
            safe = manager('show', '--property=SendSIGKILL', '--property=TimeoutStopUSec', '--property=KillMode', unit)
            if safe.get('SendSIGKILL') != 'no' or safe.get('TimeoutStopUSec') != 'infinity' or safe.get('KillMode') != 'process':
                raise ValueError('Could not verify no-force-kill service shutdown policy; service was not stopped.')
            self.running.append(unit)
            manager('stop', '--no-block', unit)
        for pid, info in processes.items():
            if any(state.get('ControlGroup') and state['ControlGroup'] in info['cgroup'] for _, state in services):
                continue
            if ancestor(pid):
                continue  # Cooperative parent drains tools; no group signals.
            proc = Path('/proc') / str(pid)
            try:
                fd = os.pidfd_open(pid)
                try:
                    if start_time(proc) == info['start']:
                        signal.pidfd_send_signal(fd, signal.SIGTERM)
                finally:
                    os.close(fd)
            except FileNotFoundError:
                pass
        end = time.monotonic() + WAIT_SECONDS
        while consumers(self.root) or any(manager('show', '--property=ActiveState', unit).get('ActiveState') not in ('inactive', 'failed') for unit in self.running):
            if time.monotonic() >= end:
                raise ValueError('Graceful shutdown timed out; installation unchanged. No forced kill. Still-stopping service safety override retained until it exits.')
            time.sleep(.1)
        self.quiescent()
        print('Updating Augment...', flush=True)

    def quiescent(self):
        if consumers(self.root):
            raise ValueError('A new target consumer launched during update; no exchange performed.')
        for unit in self.running:
            if manager('show', '--property=ActiveState', unit).get('ActiveState') not in ('inactive', 'failed'):
                raise ValueError('Owning service is not stopped: ' + unit)

    def restore(self):
        # Remove admission before starting services. Leave the no-force-kill
        # override in place on a still-draining timeout; never trade data for exit.
        self.admission.unlink(missing_ok=True)
        errors = []
        for unit, override in self.overrides:
            try:
                expected = '[Service]\nKillMode=process\nSendSIGKILL=no\nTimeoutStopSec=infinity\n'
                if os.path.lexists(override) and (override.is_symlink() or not override.is_file() or override.stat().st_uid != os.getuid() or override.read_text() != expected):
                    raise ValueError('Update shutdown override changed; retained at ' + str(override))
                state = manager('show', '--property=ActiveState', unit).get('ActiveState')
                if state not in ('inactive', 'failed') and unit in self.running:
                    raise ValueError(unit + ' is still draining; safe override retained at ' + str(override))
                override.unlink(missing_ok=True)
                manager('daemon-reload')
                if unit in self.running:
                    print('Restarting previously running ' + unit + '...', flush=True)
                    manager('start', unit)
                    if manager('show', '--property=ActiveState', unit).get('ActiveState') != 'active':
                        raise ValueError('Service restoration not active: ' + unit)
            except Exception as error:
                errors.append(str(error))
        if errors:
            raise ValueError('Service restoration needs attention: ' + '; '.join(errors))
