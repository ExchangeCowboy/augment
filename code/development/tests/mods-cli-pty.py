"""Offline real-terminal acceptance: python3 development/tests/mods-cli-pty.py NODE24."""
import errno
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
import tomllib

PRODUCT = Path(__file__).resolve().parents[2]
NODE = sys.argv[1]
RESULTS = PRODUCT.parent / 'testing/results/cortex-mods-cli'
RESULTS.mkdir(parents=True, exist_ok=True)
checks = []


def menu(data, keys, name, product=None, expected_code=0):
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 30, 140, 0, 0))
    before = termios.tcgetattr(slave)
    argv = [NODE, str(PRODUCT / 'app/cli.ts'), 'mods'] if product is None else [NODE, '--input-type=module', '-e', f'import {{modsCommand}} from {json.dumps((PRODUCT / "app/mods-command.ts").as_uri())}; await modsCommand({json.dumps(str(product))},{json.dumps(str(data))});']
    child = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, start_new_session=True, env={**os.environ, 'AUGMENT_DATA_DIR': str(data)})
    output = bytearray()

    def drain(until):
        while time.monotonic() < until:
            if select.select([master], [], [], .05)[0]:
                try:
                    chunk = os.read(master, 65536)
                except OSError as exc:
                    if exc.errno == errno.EIO:
                        return
                    raise
                if not chunk:
                    return
                output.extend(chunk)
            if child.poll() is not None:
                return
    try:
        deadline = time.monotonic() + 10
        while b'Augment Mods' not in output and child.poll() is None and time.monotonic() < deadline:
            drain(time.monotonic() + .1)
        assert b'Augment Mods' in output, output.decode(errors='replace')
        assert b'\x1b[38;2;22;156;172m' in output
        assert b'> ( ' in output or b'No installed mods' in output
        for key in keys:
            if isinstance(key, int):
                child.send_signal(key)
            else:
                os.write(master, key)
            drain(time.monotonic() + .12)
        deadline = time.monotonic() + 8
        while child.poll() is None and time.monotonic() < deadline:
            drain(time.monotonic() + .1)
        assert child.wait(timeout=2) == expected_code, output.decode(errors='replace')
        drain(time.monotonic() + .2)
        assert termios.tcgetattr(slave) == before, 'raw terminal attributes were not restored'
        assert b'\x1b[0m\x1b[?25h' in output, 'missing terminal reset/cursor cleanup'
        (RESULTS / (name + '.ansi')).write_bytes(output)
        checks.append(name)
        return output.decode(errors='replace')
    finally:
        if child.poll() is None:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
        os.close(master)
        os.close(slave)


with tempfile.TemporaryDirectory(prefix='augment-mods-pty-') as temporary:
    root = Path(temporary)
    data = root / 'data'
    (data / 'config').mkdir(parents=True)
    file = data / 'config/mods.toml'
    original = b'# Owner comments\n[mods]\nclock=true\ncortex=true\nretired=false\n'
    file.write_bytes(original)
    out = menu(data, [b' ', b'\x1b[B', b' ', b'\x1b[A', b' ', b'\r'], 'save-independent')
    assert '> ( • ) Clock' in out and '( • ) Cortex' in out
    assert 'Restart Augment' in out and 'Mod choices saved' in out
    assert tomllib.loads(file.read_text())['mods'] == {'clock': True, 'cortex': False, 'retired': False}
    out = menu(data, [b'\x1b[B', b' ', b'\r'], 'reopen-reenable')
    assert '(   ) Cortex' in out
    assert tomllib.loads(file.read_text())['mods']['cortex'] is True
    for name, key in [('escape-cancel', b'\x1b'), ('ctrl-c-cancel', b'\x03'), ('sigterm-cancel', signal.SIGTERM)]:
        file.write_bytes(original)
        out = menu(data, [b' ', key], name)
        assert 'Nothing was saved' in out
        assert file.read_bytes() == original
    missing = root / 'absent-data'
    menu(missing, [b' ', b'\x03'], 'absent-cancel')
    assert not missing.exists(), 'cancel created a data root'
    empty = root / 'empty-product'
    empty.mkdir()
    out = menu(data, [b'\r'], 'empty-mods', product=empty)
    assert 'No installed mods' in out and 'Nothing changed' in out
    invalid = empty / 'mods/broken'
    invalid.mkdir(parents=True)
    (invalid / 'mod.toml').write_text('Id="broken"\n')
    before = file.read_bytes()
    out = menu(data, [b' ', b'\r'], 'invalid-mods', product=empty)
    assert 'Unavailable:' in out and 'Nothing changed' in out
    assert file.read_bytes() == before
    many = root / 'many-product'
    for i in range(30):
        folder = many / f'mods/fixture-{i:02}'
        folder.mkdir(parents=True)
        (folder / 'mod.toml').write_text(f'Id="fixture-{i:02}"\nFriendlyName="Fixture {i:02}"\nFriendlyDescription="Offline scrolling fixture."\nAugmentVersion="1.0"\n')
    out = menu(data, [b'\x1b[A', b' ', b'\r'], 'scroll-wrap', product=many)
    assert 'Showing 9–30 of 30 mods.' in out and '> (   ) Fixture 29' in out
    choices = tomllib.loads(file.read_text())['mods']
    assert choices['fixture-29'] is False
    assert all(choices[f'fixture-{i:02}'] is True for i in range(29))

(RESULTS / 'pty-results.json').write_text(json.dumps({'passed': len(checks), 'cases': checks, 'terminal_attributes_restored': True, 'model_calls': 0}, indent=2) + '\n')
print(json.dumps({'passed': len(checks), 'cases': checks}))
