"""Real Augment CLI private vault form, offline HTTP provider, synthetic values only."""
import errno,fcntl,http.server,json,os,pty,select,signal,struct,subprocess,sys,termios,threading,time,uuid
from pathlib import Path
NODE,PRODUCT,RESULTS=sys.argv[1],Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve()
RESULTS.mkdir(parents=True,exist_ok=True)
ROOT=RESULTS/'data';(ROOT/'config').mkdir(parents=True,exist_ok=True)
secret='synthetic-pty-'+uuid.uuid4().hex
rotated='synthetic-rotation-'+uuid.uuid4().hex
calls=[];states=[];entry=None
class Provider(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  global entry
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(body)
  messages=json.loads(body['messages'][0]['content'].rsplit('## Current conversation\n\n',1)[1])
  # Actions are scripted plumbing, not live-model independent behavior.
  last=max(i for i,m in enumerate(messages) if m['role']=='user');current=messages[last+1:]
  loaded=any(m['role']=='tool' and '"name":"load-skill"' in m['content'].replace(' ','') for m in current)
  outcome=None
  for m in reversed(current):
   try:
    value=json.loads(m['content'])
    if m['role']=='tool' and value.get('name')=='password-vault':outcome=value;break
   except (ValueError,TypeError,AttributeError):pass
  if not loaded:action={'kind':'tool','tool':'load-skill','arguments':{'name':'password-vault-use'}}
  elif outcome is None:
   n=sum(m['role']=='user' for m in messages)
   args={'action':'add','title':'Local synthetic account','target':'https://example.invalid/login'}
   if n==2:args={'action':'update','id':entry['id'],'revision':entry['revision']}
   branches=body['response_format']['json_schema']['schema']['properties']['action']['anyOf']
   branch=next(b for b in branches if b['properties'].get('tool',{}).get('enum')==['password-vault'])
   args={k:args.get(k) for k in branch['properties']['arguments']['properties']}
   action={'kind':'tool','tool':'password-vault','arguments':args}
  else:
   if outcome.get('ok'):entry=outcome['data']['entry']
   states.append(outcome)
   action={'kind':'reply','message':'PRIVATE-FLOW-COMPLETE-'+str(len(states))}
  payload=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':action})}}]}).encode()
  self.send_response(200);self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Provider);threading.Thread(target=server.serve_forever,daemon=True).start()
(ROOT/'config/augment.toml').write_text(f'[skill_learning]\nbackground=false\nforeground=false\n[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\nmodel="offline-vault-fixture"\n[access]\nlevel=3\n')
import re
ids=[re.search(r'^Id\s*=\s*"([^"]+)"',p.read_text(),re.M)[1] for p in (PRODUCT/'mods').glob('*/mod.toml')]
(ROOT/'config/mods.toml').write_text('[mods]\n'+''.join(f'{i}={str(i in ["password-vault","remember","diagnostics","load-skill"]).lower()}\n' for i in ids))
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
 send('update this account\r')
 # Wait for second private form, rather than matching the previous prompt.
 end=time.monotonic()+12
 while raw.count(b'Username:')<2 and time.monotonic()<end:drain(.05)
 assert raw.count(b'Username:')==2
 if os.environ.get('AUGMENT_VAULT_PTY_INTERRUPT'):
  send('interrupted-user\r');send('unfinished-password');child.send_signal(signal.SIGTERM);child.wait(timeout=10);drain()
  assert termios.tcgetattr(slave)==before,'interruption left raw terminal enabled'
  for p in ROOT.rglob('*'):
   if p.is_file():assert b'unfinished-password' not in p.read_bytes()
  checks.append('SIGTERM during private update restores terminal and leaves prior entry unchanged')
  probe=subprocess.run([NODE,'--input-type=module','-e',f"import {{Vault}} from {json.dumps(str(PRODUCT/'mods/password-vault/store.ts'))};const v=new Vault({json.dumps(str(ROOT))});console.log(JSON.stringify(v.list()));v.close();"],capture_output=True,text=True,check=True)
  remaining=json.loads(probe.stdout);assert len(remaining)==1 and remaining[0]['revision']==1
  (RESULTS/'result.json').write_text(json.dumps({'product':str(PRODUCT),'passed':len(checks),'checks':checks,'interrupted':True,'remaining':remaining},indent=2)+'\n')
  print(json.dumps({'passed':len(checks),'interrupted':True}));sys.exit(0)
 send('fixture-user-updated\r');send(rotated+'\r');wait('PRIVATE-FLOW-COMPLETE-2','private update replaces same entry')
 assert entry['revision']==2 and entry['username']=='fixture-user-updated'
 send('cancel adding another account\r')
 end=time.monotonic()+12
 while raw.count(b'Username:')<3 and time.monotonic()<end:drain(.05)
 assert raw.count(b'Username:')==3
 send('do-not-save\r');send('cancelled-secret');send('\x03');wait('PRIVATE-FLOW-COMPLETE-3','Ctrl-C cancels private entry without false success')
 assert states[-1]['ok'] is False
 send('/exit\r');child.wait(timeout=8);drain()
 assert child.returncode==0
 assert termios.tcgetattr(slave)==before;checks.append('terminal attributes restored after successful and cancelled entry')
 # Raw terminal, complete offline provider requests, durable memory and diagnostic files.
 serialized=json.dumps(calls).encode()
 for value in [secret,rotated,'cancelled-secret']:
  assert value.encode() not in raw
  assert value.encode() not in serialized
  for p in ROOT.rglob('*'):
   if p.is_file():assert value.encode() not in p.read_bytes(),str(p)
 checks.append('passwords absent from actual provider input, chat SQLite, diagnostics and terminal capture')
 assert (ROOT/'memory/mainmemory.db').exists();assert list((ROOT/'data/diagnostics/runs').glob('*.jsonl'))
 assert len(calls)==9 and len(states)==3;checks.append('nine real offline provider calls including three required usage loads; three durable vault outcomes')
 (RESULTS/'provider-requests.json').write_text(json.dumps(calls,indent=2)+'\n')
 (RESULTS/'result.json').write_text(json.dumps({'product':str(PRODUCT),'root':str(ROOT),'passed':len(checks),'checks':checks,'provider_calls':len(calls),'final_entry':entry,'outcomes':states,'synthetic':True},indent=2)+'\n')
 print(json.dumps({'passed':len(checks),'checks':checks}))
finally:
 (RESULTS/'provider-requests.json').write_text(json.dumps(calls,indent=2)+'\n')
 (RESULTS/'session.ansi').write_bytes(raw)
 if child.poll() is None:child.kill();child.wait()
 os.close(master);os.close(slave);server.shutdown();server.server_close()
