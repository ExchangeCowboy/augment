"""Actual installed interactive CLI + HTTP provider fixture + controlling Bash PTY."""
import argparse,fcntl,json,os,pty,select,shutil,signal,struct,termios,threading,time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
p=argparse.ArgumentParser();p.add_argument('--failure',action='store_true');p.add_argument('--product',required=True,type=Path);p.add_argument('--node',required=True);p.add_argument('--out',required=True,type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=False)
home=a.out/'home';home.mkdir(mode=0o700);root=home/'.augment';shutil.copytree(a.product,root)
requests=[]
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));requests.append(body)
  action={'kind':'tool','tool':'backup','arguments':{'location':None}} if len(requests)==1 else {'kind':'reply','message':'PTY_REAL_TUI_BACKUP_DONE'}
  self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':action})}}]}).encode())
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
(root/'config/augment.toml').write_text(f'''[provider]
type="openai-compatible"
base_url="http://127.0.0.1:{server.server_port}/v1"
model="local-pty-fixture"
[access]
level=5
[skill_learning]
foreground=false
background=false
[onboarding]
first_run=false
''')
(root/'identity/soul.md').write_text('Name: Fixture\nSynthetic terminal regression personality.\n')
(root/'workspace').mkdir(exist_ok=True);(root/'workspace/owner.txt').write_text('whole fixture owner data')
if a.failure:os.mkfifo(root/'workspace/unsupported-fifo')
pid,fd=pty.fork()
if pid==0:
 os.environ.update(HOME=str(home),PS1='TUI_SHELL> ',TERM='xterm-256color',PYTHONDONTWRITEBYTECODE='1');os.environ.pop('AUGMENT_DATA_DIR',None);os.chdir(home);os.execv('/bin/bash',['bash','--noprofile','--norc','-i'])
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',32,120,0,0));output=b'';samples=[]
def drain(d=.1):
 global output
 end=time.monotonic()+d
 while time.monotonic()<end:
  ready,_,_=select.select([fd],[],[],min(.05,max(0,end-time.monotonic())))
  if ready:
   try:output+=os.read(fd,65536)
   except OSError:return

def until(s,t=30):
 end=time.monotonic()+t
 while s not in output and time.monotonic()<end:drain()
 assert s in output,(s,output[-6000:])
try:
 until(b'TUI_SHELL> ');before=termios.tcgetattr(fd);shell_fg=os.tcgetpgrp(fd)
 os.write(fd,f'{a.node} {root/"app/cli.ts"}\n'.encode());drain(2)
 active_fg=os.tcgetpgrp(fd);assert active_fg!=shell_fg,output[-4000:];active_modes=termios.tcgetattr(fd)
 os.write(fd,b'can you back yourself up please?\r')
 end=time.monotonic()+90;sent_mouse=False
 while time.monotonic()<end and b'PTY_REAL_TUI_BACKUP_DONE' not in output:
  drain(.05);samples.append(os.tcgetpgrp(fd));assert samples[-1]==active_fg,output[-4000:]
  if requests and not sent_mouse:os.write(fd,b'\x1b[<64;42;13M\x1b[<19;64;42m');sent_mouse=True
 until(b'PTY_REAL_TUI_BACKUP_DONE');assert sent_mouse;assert b'Stopped' not in output
 phases=[b'Backup starting.',b'Backup: preparing a consistent snapshot',b'Backup: copying whole installation']
 if not a.failure:phases += [b'Backup: verifying copied files',b'Backup verified and complete:']
 else:phases += [b'Backup failed:',b'Unsupported special file']
 positions=[output.index(v) for v in phases];assert positions==sorted(positions),positions
 assert len(requests)==2,'fixture must execute backup, not correct malformed responses'
 assert termios.tcgetattr(fd)==active_modes,'actual TUI modes changed'
 # Clear any partially composed fixture input, prove owner command input remains usable.
 os.write(fd,b'\x15/version\r');drain(1);assert os.tcgetpgrp(fd)==active_fg
 os.write(fd,b'\x15/exit\r');drain(2);assert os.tcgetpgrp(fd)==shell_fg,output[-4000:];assert termios.tcgetattr(fd)==before
 backups=list((root/'backup').glob('Fixture-*'))
 if a.failure:assert not backups and b'Backup verified and complete:' not in output
 else:
  assert len(backups)==1
  assert (backups[0]/'workspace/owner.txt').read_text()=='whole fixture owner data'
 assert not (home/'.cache/augment-bootstrap/updating.json').exists()
 os.write(fd,b'printf "ACTUAL_TUI_SHELL_OK\\n"\n');until(b'ACTUAL_TUI_SHELL_OK\r\n')
 result=dict(ok=True,actualInstalledCLI=True,actualHTTPProviderAdapter=True,liveModel=False,build=json.loads((root/'app/build-info.json').read_text()) if (root/'app/build-info.json').exists() else None,shellForeground=shell_fg,activeForeground=active_fg,foregroundSamples=samples,mouseInputStayedInTUI=True,modesRestored=True,usableShell=True,backup=str(backups[0]) if backups else None,failureCase=a.failure,visibleRuntimePhases=True,providerRequests=len(requests))
 (a.out/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({k:v for k,v in result.items() if k!='foregroundSamples'}))
finally:
 (a.out/'pty.txt').write_bytes(output)
 try:
  fg=os.tcgetpgrp(fd)
  if fg!=pid:os.killpg(fg,signal.SIGCONT);os.killpg(fg,signal.SIGKILL)
 except ProcessLookupError:pass
 try:os.kill(pid,signal.SIGKILL)
 except ProcessLookupError:pass
 os.close(fd);os.waitpid(pid,0);server.shutdown();server.server_close();thread.join()
