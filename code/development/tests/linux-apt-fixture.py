"""Bootstrap approvals with fake OS tools only; never call real apt/sudo/npm/node."""
import sys, tempfile, shutil, os, json
from pathlib import Path
root=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(root/'testing/results/installer'))
from pty_harness import Terminal
scenario=sys.argv[1]
with tempfile.TemporaryDirectory(prefix='installer-apt-') as directory:
 fixture=Path(directory); bin=fixture/'bin';bin.mkdir()
 shutil.copy2(root/'code/install.sh',fixture/'install.sh')
 (fixture/'app').mkdir();(fixture/'app/install.ts').write_text('')
 for name in ['package.json','package-lock.json']:(fixture/name).write_text('{}')
 scripts={
 'node': '#!/bin/sh\nif [ "$1" = -e ] && [ "$SCENARIO" != npm-only ] && [ ! -f "$FIXTURE/repaired" ]; then exit 1; fi\nexit 0\n',
 'npm': '#!/bin/sh\nif [ "$SCENARIO" != node-only ] && [ ! -f "$FIXTURE/repaired" ]; then exit 1; fi\nexit 0\n',
 'apt-cache': '#!/bin/sh\nprintf "  Candidate: 26.1.0\\n"\n',
 'apt-get': '#!/bin/sh\nprintf "%s\\n" "$@" > "$FIXTURE/apt-args"\n/bin/touch "$FIXTURE/repaired"\n',
 'sudo': '#!/bin/sh\n[ "$1" = apt-get ] || exit 90\nexec "$@"\n'
 }
 for name,text in scripts.items():file=bin/name;file.write_text(text);file.chmod(0o700)
 env={**os.environ,'PATH':str(bin)+':/usr/bin:/bin','FIXTURE':str(fixture),'SCENARIO':scenario}
 t=Terminal(['/bin/bash',str(fixture/'install.sh')],env,fixture/'pty.log')
 try:
  t.expect(r'Please approve those installations \(Y/n\)');t.send('y');t.proc.wait(timeout=10)
  assert t.proc.returncode==0,(t.proc.returncode,t.text)
  args=(fixture/'apt-args').read_text().splitlines()
  expected=['install','-y']+(['nodejs'] if scenario=='node-only' else ['npm'] if scenario=='npm-only' else ['nodejs','npm'])
  assert args==expected,{'scenario':scenario,'approved_package_arguments':expected,'actual':args,'output':t.text}
  print(json.dumps({'scenario':scenario,'actual_apt_argv':args}))
 finally:t.close()
