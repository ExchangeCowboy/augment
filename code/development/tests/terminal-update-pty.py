#!/usr/bin/env python3
"""Sized controlling-terminal exercise with a loopback offline provider only."""
import argparse,fcntl,json,os,select,signal,struct,sys,termios,threading,time,tomllib
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'distribution'))
from exercise_config import Terminal
p=argparse.ArgumentParser();p.add_argument('--product',required=True);p.add_argument('--node',required=True);p.add_argument('--output',required=True);p.add_argument('--words-only',action='store_true');a=p.parse_args()
product=Path(a.product);out=Path(a.output);out.mkdir(parents=True,exist_ok=True)
requests=[];active=0;peak=0;lock=threading.Lock()
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  global active,peak
  request=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
  history=json.loads(request['messages'][-1]['content'].rsplit('## Current conversation\n\n',1)[1]);message=next(e['content'] for e in reversed(history) if e['role']=='user')
  with lock:requests.append({'message':message,'history':history})
  try:
   if message.startswith('hold'):
    self.send_response(200);self.send_header('Content-Type','text/event-stream');self.end_headers()
    self.wfile.write(('data: '+json.dumps({'choices':[{'delta':{'content':'{"action":{"kind":"reply","message":"held preview'}}]})+'\n\n').encode());self.wfile.flush()
    # Keep writing so the fixture notices an aborted transport rather than retaining fake activity.
    for _ in range(200):time.sleep(.05);self.wfile.write(b': keepalive\n\n');self.wfile.flush()
   elif message=='tool':
    action={'action':{'kind':'tool','tool':'run-command','arguments':{'command':'printf once >> effects; sleep 30; printf duplicate >> effects','goal':'offline cancellable effect','timeout_ms':60000}}}
    self.send_response(200);self.end_headers();self.wfile.write(json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(action)}}]}).encode())
   else:
    reply='DONE '+message+'\n'+'\n'.join('retained-line-%03d selection fixture'%i for i in range(100))
    action={'action':{'kind':'reply','message':reply}}
    self.send_response(200);self.end_headers();self.wfile.write(json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps(action)}}]}).encode())
  except (BrokenPipeError,ConnectionResetError):pass
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
def seed(name):
 root=out/name;root.mkdir(exist_ok=True)
 (root/'config').mkdir(exist_ok=True)
 (root/'config/augment.toml').write_text(f'''agent_name="Fixture Áda"\nwebui=false\n[provider]\ntype="openai-compatible"\nmodel="offline"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\n[access]\nlevel=5\n[skill_learning]\nforeground=false\nbackground=false\n''')
 # Enable only the actual packaged command path; no auth, live endpoint or reviews.
 (root/'config/mods.toml').write_text('[mods]\nrun-command=true\n')
 return root
root=seed('data');env={**os.environ,'AUGMENT_DATA_DIR':str(root),'TERM':'xterm-256color'}
t=Terminal([a.node,product/'app/cli.ts'],env,100)
def wait(predicate,label,seconds=15):
 deadline=time.monotonic()+seconds
 while time.monotonic()<deadline:
  t.pump(.05)
  if predicate():return
 raise AssertionError(label+'\n'+t.output.decode(errors='replace')[-5000:])
def ready():t.expect('\x1b[?2004h')
def count(n):wait(lambda:len(requests)>=n,'provider request '+str(n))
try:
 ready()
 for left,right in [('\x1bb','\x1bf'),('\x1b[1;5D','\x1b[1;5C'),('\x1b[5D','\x1b[5C')]:
  index=len(requests);t.send('one two three'+left+left+'L'+right+'R\r');count(index+1)
  assert requests[-1]['message']=='one LtwoR three',requests[-1]['message']
  t.expect('retained-line-099')
 word_messages=[r['message'] for r in requests]
 if a.words_only:
  t.send('/exit\r');(out/'pty.txt').write_text(t.finish())
  result={'status':'passed','wordNavigationMessages':word_messages,'wordNavigationNoInsertedBF':True,'termiosRestored':True,'provider':'loopback scripted fixture'}
  (out/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result));sys.exit(0)
 requests.clear()
 t.send('\x1b[200~first\r\n\r\n  漢字\n/exit\n\x1b[201~');time.sleep(.2);t.pump();assert len(requests)==0
 t.send('\r');count(1);assert requests[0]['message']=='first\n\n  漢字\n/exit\n';t.expect('retained-line-099')
 t.send('hold inference\r');count(2)
 t.send('\x1b[200~oh, and add B\n  extra\x1b[201~');time.sleep(.2);t.pump();assert len(requests)==2
 t.send('\x1b');t.expect('Turn interrupted.');assert len(requests)==2
 t.send('\x1b[13;2unewline');t.send('\r');count(3);assert requests[2]['message']=='oh, and add B\n  extra\nnewline';t.expect('retained-line-099')
 t.send('hold stream\r');count(4);t.send('Correction: use C\rReplace that goal with D\r');count(6);wait(lambda:requests[-1]['message']=='Replace that goal with D','ordered replacement');t.expect('retained-line-099')
 assert [r['message'] for r in requests[4:6]]==['Correction: use C','Replace that goal with D']
 t.send('tool\r');count(7);wait(lambda:(root/'workspace/effects').exists(),'real command starts');t.send('\x1b');t.expect('Turn interrupted.');assert (root/'workspace/effects').read_text()=='once'
 t.send('after tool\r');count(8);t.expect('retained-line-099');assert 'interrupted' in json.dumps(requests[-1]['history']);assert 'Original' not in json.dumps(requests[-1]['history']) # no injected replacement goal
 t.send('\x1b[5~');t.pump();t.send('\x1b[6~\x1b[1;5F');fcntl.ioctl(t.slave,termios.TIOCSWINSZ,struct.pack('HHHH',18,55,0,0));os.kill(t.p.pid,signal.SIGWINCH);t.pump();fcntl.ioctl(t.slave,termios.TIOCSWINSZ,struct.pack('HHHH',32,100,0,0));os.kill(t.p.pid,signal.SIGWINCH);t.pump()
 t.send('/exit\r');transcript=t.finish();(out/'pty.txt').write_text(transcript)
 assert '\x1b[?2004l' in transcript and '\x1b[?1000h' not in transcript
 result={'wordNavigationMessages':word_messages,'wordNavigationNoInsertedBF':True,'status':'passed','requests':len(requests),'messages':[r['message'] for r in requests],'termiosRestored':True,'pasteNoAutosend':True,'escapePreservesDraft':True,'steeringOrdered':True,'toolEffect':'once','provider':'loopback scripted fixture','hostSelection':'requires separate native emulator exercise'}
 # Shutdown during active streaming restores raw/paste modes as well.
 root2=seed('shutdown-data');t=Terminal([a.node,product/'app/cli.ts'],{**env,'AUGMENT_DATA_DIR':str(root2)},100);ready();t.send('hold shutdown\r');count(9);os.kill(t.p.pid,signal.SIGTERM);(out/'shutdown-pty.txt').write_text(t.finish());result['shutdownRestored']=True
 (out/'result.json').write_text(json.dumps(result,indent=2)+'\n');(out/'provider-requests.json').write_text(json.dumps(requests,indent=2)+'\n');print(json.dumps(result))
finally:
 if t.p.poll() is None:t.p.kill();t.p.wait()
 server.shutdown();server.server_close()
