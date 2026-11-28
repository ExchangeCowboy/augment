"""Real CLI private entry -> LAN Basic 200/401, offline scripted provider; synthetic secrets."""
import errno,fcntl,http.server,json,os,pty,select,signal,struct,subprocess,sys,termios,threading,time,uuid
from pathlib import Path
NODE,PRODUCT,RESULTS=sys.argv[1],Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve()
RESULTS.mkdir(parents=True,exist_ok=True)
ROOT=RESULTS/'data';(ROOT/'config').mkdir(parents=True,exist_ok=True)
secret='synthetic-lan-'+uuid.uuid4().hex
rotated='synthetic-rotation-'+uuid.uuid4().hex
calls=[];states=[];entry=None
expected=None
class Endpoint(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  import base64
  good=self.headers.get('Authorization')=='Basic '+base64.b64encode(('fixture-user:'+str(expected)).encode()).decode()
  if self.path=='/redirect':self.send_response(302);self.send_header('Location','http://8.8.8.8/'+secret)
  else:self.send_response(200 if good else 401);self.send_header('WWW-Authenticate','Basic realm="synthetic"')
  self.end_headers();self.wfile.write(secret.encode())
lan=os.environ.get('AUGMENT_HTTP_LAN')
if not lan:raise SystemExit('Set AUGMENT_HTTP_LAN to the explicit local interface address for this optional test.')
endpoint=http.server.ThreadingHTTPServer((lan,0),Endpoint);threading.Thread(target=endpoint.serve_forever,daemon=True).start()
target=f'http://{lan}:{endpoint.server_port}/'
expected=secret
class Provider(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  global entry
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(body)
  messages=json.loads(body['messages'][0]['content'].rsplit('## Current conversation\n\n',1)[1])
  # Actions are scripted plumbing, not live-model independent behavior.
  if len(calls)%2:
   n=(len(calls)+1)//2
   args={'action':'add','title':'Local synthetic account','target':target}
   if n>=2:args={'action':'http-basic','id':entry['id']}
   branches=body['response_format']['json_schema']['schema']['properties']['action']['anyOf']
   branch=next(b for b in branches if b['properties'].get('tool',{}).get('enum')==['password-vault'])
   args={k:args.get(k) for k in branch['properties']['arguments']['properties']}
   action={'kind':'tool','tool':'password-vault','arguments':args}
  else:
   # Last result is wrapped by the real Agent, and is also visible in provider input.
   for m in reversed(messages):
    try:
     parsed=json.loads(m['content'])
     if parsed.get('name')=='password-vault':
      if parsed.get('ok') and 'entry' in parsed.get('data',{}):entry=parsed['data']['entry']
      states.append(parsed);break
    except (ValueError,TypeError,AttributeError):pass
   action={'kind':'reply','message':'PRIVATE-FLOW-COMPLETE-'+str(len(calls)//2)}
  payload=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':action})}}]}).encode()
  self.send_response(200);self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Provider);threading.Thread(target=server.serve_forever,daemon=True).start()
(ROOT/'config/augment.toml').write_text(f'[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\nmodel="offline-vault-fixture"\n[access]\nlevel=3\n')
import re
ids=[re.search(r'^Id\s*=\s*"([^"]+)"',p.read_text(),re.M)[1] for p in (PRODUCT/'mods').glob('*/mod.toml')]
(ROOT/'config/mods.toml').write_text('[mods]\n'+''.join(f'{i}={str(i in ["password-vault","remember","diagnostics"]).lower()}\n' for i in ids))
master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',24,90,0,0));before=termios.tcgetattr(slave)
def controlling():
 os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0)
child=subprocess.Popen([NODE,str(PRODUCT/'app/cli.ts')],stdin=slave,stdout=slave,stderr=slave,preexec_fn=controlling,env={**os.environ,'AUGMENT_DATA_DIR':str(ROOT),'TERM':'xterm-256color','NO_COLOR':'1'})
raw=bytearray();checks=[]
def drain(seconds=.15):
 until=time.monotonic()+seconds
 while time.monotonic()<until:
  if select.select([master],[],[],.02)[0]:
   try:raw.extend(os.read(master,65536))
   except OSError as e:
    if e.errno==errno.EIO:return
    raise
def wait(text,label,timeout=12):
 end=time.monotonic()+timeout
 while text.encode() not in raw and child.poll() is None and time.monotonic()<end:drain(.05)
 assert text.encode() in raw,label+': '+repr(raw[-1600:])
 checks.append(label)
def send(s):os.write(master,s.encode());drain()
try:
 wait('YOU','interactive owner console starts')
 send('save this account\r');wait('Username:','agent add opens dedicated private TUI')
 send('fixture-user\r');wait('Password:','private username field accepted')
 send(secret+'\r');wait('PRIVATE-FLOW-COMPLETE-1','actual Agent receives metadata and completes')
 assert secret.encode() not in raw;assert b'*'*len(secret) in raw;checks.append('password masked; no plaintext terminal output')
 assert entry and entry['revision']==1
 send('use the saved account\r');wait('PRIVATE-FLOW-COMPLETE-2','actual Agent uses Basic auth over nonloopback LAN')
 assert states[-1]['data']['status']==200
 expected=rotated
 send('use it again\r');wait('PRIVATE-FLOW-COMPLETE-3','actual Agent sees auth rejection not a generic vault error')
 assert states[-1]['data']['status']==401 and states[-1]['data']['diagnostic']['code']=='auth_rejected'
 send('/exit\r');child.wait(timeout=8);drain()
 assert child.returncode==0
 assert termios.tcgetattr(slave)==before;checks.append('terminal attributes restored after private entry and HTTP use')
 # Raw terminal, complete offline provider requests, durable memory and diagnostic files.
 serialized=json.dumps(calls).encode()
 for value in [secret,rotated,'cancelled-secret']:
  assert value.encode() not in raw
  assert value.encode() not in serialized
  for p in ROOT.rglob('*'):
   if p.is_file():assert value.encode() not in p.read_bytes(),str(p)
 checks.append('passwords absent from actual provider input, chat SQLite, diagnostics and terminal capture')
 assert (ROOT/'memory/mainmemory.db').exists();assert list((ROOT/'diagnostics/runs').glob('*.jsonl'))
 assert len(calls)==6 and len(states)==3;checks.append('six real offline provider calls; private add and LAN 200/401 durable outcomes')
 (RESULTS/'provider-requests.json').write_text(json.dumps(calls,indent=2)+'\n')
 (RESULTS/'result.json').write_text(json.dumps({'product':str(PRODUCT),'root':str(ROOT),'passed':len(checks),'checks':checks,'provider_calls':len(calls),'final_entry':entry,'outcomes':states,'synthetic':True},indent=2)+'\n')
 print(json.dumps({'passed':len(checks),'checks':checks}))
finally:
 (RESULTS/'provider-requests.json').write_text(json.dumps(calls,indent=2)+'\n')
 (RESULTS/'session.ansi').write_bytes(raw)
 if child.poll() is None:child.kill();child.wait()
 os.close(master);os.close(slave);server.shutdown();server.server_close();endpoint.shutdown();endpoint.server_close()