#!/usr/bin/env python3
"""Sized controlling-terminal exercise with a loopback offline provider only."""
import argparse,fcntl,json,os,select,signal,struct,sys,termios,threading,time,tomllib,shutil
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'distribution'))
from exercise_config import Terminal
p=argparse.ArgumentParser();p.add_argument('--product',required=True);p.add_argument('--node',required=True);p.add_argument('--output',required=True);p.add_argument('--words-only',action='store_true');p.add_argument('--backup-only',action='store_true');a=p.parse_args()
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
   elif message=='backup native':
    action={'kind':'reply','message':'BACKUP-QUEUED-CHAT-READY'} if history[-1]['role']=='tool' else {'kind':'tool','tool':'run-command','arguments':{'command':'augment backup','goal':'copy synthetic installation','timeout_ms':60000}}
    if action['kind']=='tool':
     branch=next(branch for branch in request['response_format']['json_schema']['schema']['properties']['action']['anyOf'] if branch['properties'].get('tool',{}).get('enum')==['run-command'])
     action['arguments']={key:action['arguments'].get(key) for key in branch['properties']['arguments']['properties']}
    self.send_response(200);self.end_headers();self.wfile.write(json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':action})}}]}).encode())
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
if a.backup_only:
 source=product;target=out/'native-product'
 for folder in ('app','config','identity','mods','tools','skills'):
  shutil.copytree(source/folder,target/folder,ignore=lambda directory,names:[name for name in names if name in ('node_modules','__pycache__','.revisions') or Path(directory)==source/'app' and name in ('logs','temp','runtime')])
 for location in ('node_modules','app/node_modules'):
  if (source/location).exists():(target/location).symlink_to((source/location).resolve(),target_is_directory=True)
 if (source/'package.json').exists():shutil.copyfile(source/'package.json',target/'package.json')
 product=target
root=seed('native-product' if a.backup_only else 'data');env={**os.environ,'AUGMENT_DATA_DIR':str(root),'TERM':'xterm-256color'}
if a.backup_only:
 ids=[tomllib.loads(path.read_text())['Id'] for path in (product/'mods').glob('*/mod.toml')]
 (root/'config/mods.toml').write_text('[mods]\n'+''.join(name+'='+str(name=='run-command').lower()+'\n' for name in ids))
 (root/'workspace').mkdir(exist_ok=True)
 with (root/'workspace/large-payload').open('wb') as file:
  for _ in range(128):file.write(b'X'*(1024*1024))
 home=out/'home';home.mkdir(mode=0o700)
 env={'HOME':str(home.resolve()),'PATH':str(Path(a.node).parent)+':/usr/bin:/bin','LANG':'C.UTF-8','TERM':'xterm-256color','NO_COLOR':'1','PYTHONDONTWRITEBYTECODE':'1','AUGMENT_DATA_DIR':str(root.resolve())}
t=Terminal([a.node,product/'app/cli.ts'],env,100)
def wait(predicate,label,seconds=15):
 deadline=time.monotonic()+seconds
 while time.monotonic()<deadline:
  t.pump(.05)
  if predicate():return
 raise AssertionError(label+'\n'+t.output.decode(errors='replace')[-5000:])
def ready():t.expect('\x1b[?2004h')
def count(n):wait(lambda:len(requests)>=n,'provider request '+str(n))
if a.backup_only:
 try:
  ready();t.send('backup native\r');t.expect('BACKUP-QUEUED-CHAT-READY');t.expect('snapshot captured')
  jobs=list((root/'app/temp/command-jobs').glob('*.json'));assert len(jobs)==1
  original=json.loads(jobs[0].read_text());assert original['state']=='running',original
  t.send('still talking\r');count(3);t.expect('DONE still talking')
  wait(lambda:json.loads(jobs[0].read_text())['state'] not in ('queued','running'),'native backup terminal outcome',60)
  result=json.loads(jobs[0].read_text());assert result['state']=='succeeded',result
  assert len(list((root/'app/temp/command-jobs').glob('*.json')))==1,'backup replayed'
  path=next(Path(line) for line in result['result']['stdout'].splitlines() if line.startswith('/'))
  sys.path.insert(0,str(product/'app'));from backup import validate
  validate(path);t.send('/exit\r');(out/'backup-pty.txt').write_text(t.finish())
  report={'status':'passed','jobId':result['id'],'terminalState':result['state'],'providerRequests':len(requests),'responsiveConversationWhileActive':True,'verifiedSnapshot':str(path),'termiosRestored':True,'provider':'loopback offline fixture'}
  (out/'result.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
 finally:
  if t.p.poll() is None:t.close()
  server.shutdown();server.server_close()
 sys.exit(0)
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
