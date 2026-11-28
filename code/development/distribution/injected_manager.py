#!/usr/bin/env python3
"""Isolated config/restart/uninstall manager seam. Never calls a real manager."""
import json, os, pwd, subprocess, sys
from pathlib import Path
home=Path(os.environ['HOME']).resolve()
assert str(home)==os.environ['AUGMENT_TEST_MANAGER_HOME'] and home!=Path(pwd.getpwuid(os.getuid()).pw_dir).resolve()
config=Path(os.environ['XDG_CONFIG_HOME']).resolve();assert config.is_relative_to(home)
target=config/'systemd/user/augment.service';statefile=home/'manager-state.json';log=home/'manager-calls.jsonl'
state=json.loads(statefile.read_text()) if statefile.exists() else {'loaded':False,'active':False,'enabled':False,'invocation':0}
args=sys.argv[1:];tool=Path(sys.argv[0]).name
with log.open('a') as f:f.write(json.dumps([tool,*args])+'\n')
cmd=next((a for a in args if not a.startswith('-')),None)
if tool=='systemd-analyze':
    if cmd=='unit-paths':print(target.parent)
    elif cmd=='verify':sys.exit(subprocess.run([os.environ['AUGMENT_TEST_REAL_ANALYZE'],*args]).returncode)
    else:raise AssertionError(args)
elif tool=='loginctl':
    assert cmd=='show-user',args
    print('Linger=yes')
elif tool=='systemctl':
    if cmd=='show-environment':pass
    elif cmd=='daemon-reload':state['loaded']=target.exists()
    elif cmd=='show':
        print('LoadState='+('loaded' if state['loaded'] else 'not-found'))
        print('FragmentPath='+(str(target) if state['loaded'] else ''))
        print('Transient=no\nUnitFileState='+('enabled' if state['enabled'] else 'disabled' if state['loaded'] else ''))
        print('ActiveState='+('active' if state['active'] else 'inactive'))
        print('InvocationID='+str(state['invocation']))
        print('ExecStart='+str(home/'.augment/app/node-runtime/bin/node')+' '+str(home/'.augment/app/cli.ts')+' daemon')
        print('ControlGroup=/injected/augment.service')
        print('SendSIGKILL=no\nTimeoutStopUSec=infinity\nKillMode=process')
    elif cmd=='enable':state.update(enabled=True,active=True,invocation=state['invocation']+1)
    elif cmd=='disable':state.update(enabled=False,active=False)
    elif cmd=='is-enabled':sys.exit(0 if state['enabled'] else 1)
    elif cmd=='is-active':sys.exit(0 if state['active'] else 3)
    elif cmd in ['list-unit-files','list-units']:
        if state['loaded']:print('augment.service enabled' if cmd=='list-unit-files' else 'augment.service loaded active running injected')
    elif cmd=='try-restart':
        assert state['active'];state['invocation']+=1
    elif cmd=='stop':state['active']=False
    elif cmd=='start':state.update(active=True,invocation=state['invocation']+1)
    else:raise AssertionError(args)
else:raise AssertionError(tool)
statefile.write_text(json.dumps(state)+'\n')
