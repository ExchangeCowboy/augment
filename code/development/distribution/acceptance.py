"""Read actual LAN bytes and exercise native downloaded offline installer PTY flow."""
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'testing/results/installer/usability-fix'

if __name__ == '__main__':
    subprocess.run([sys.executable, str(OUT / 'lan-readback.py')], check=True)
    subprocess.run([sys.executable, str(OUT / 'pty-flow.py'), 'remote-acceptance-' + str(time.time_ns())], check=True)
