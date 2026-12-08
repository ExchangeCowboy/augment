"""Lite actual CLI private form -> host trust -> real SSH mutation and readback, offline model."""
import errno,fcntl,http.server,json,os,pty,select,signal,struct,subprocess,sys,termios,threading,time,uuid,re
from pathlib import Path
NODE,PRODUCT,RESULTS=sys.argv[1],Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve()
RESULTS.mkdir(parents=True,exist_ok=True)
ROOT=RESULTS/'data';(ROOT/'config').mkdir(parents=True,exist_ok=True)
service=subprocess.Popen([NODE,str(Path(__file__).with_name('password-vault-ssh-server.ts')),str(PRODUCT),str(ROOT)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
info=json.loads(service.stdout.readline());secret='synthetic-private-ssh-'+uuid.uuid4().hex
calls=[];states=[];entry=None;recovery=bool(os.environ.get('AUGMENT_SSH_PTY_RESET'))
class Provider(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  global entry
  body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(body)
  messages=json.loads(body['messages'][0]['content'].rsplit('## Current conversation\n\n',1)[1])
  if len(calls)%2:
   step=(len(calls)+1)//2
   if step==1:args={'action':'add','title':'Private SSH local fixture','target':info['target']}
   elif step==2:args={'action':'ssh-exec','id':entry['id'],'command':'printf first-use-no-prompt'}
   elif step==3:args={'action':'ssh-trust','id':entry['id']}
   elif step==4:args={'action':'ssh-exec','id':entry['id'],'command':'printf private-form-ssh-state > owner-operation; printf real-ssh-output'}
   elif step==5:args={'action':'ssh-exec','id':entry['id'],'command':'cat owner-operation'}
   elif recovery and step==6:args={'action':'ssh-exec','id':entry['id'],'command':'printf must-not-execute'}
   elif recovery and step in [7,8]:args={'action':'ssh-reset',**{k:states[5]['data'][k] for k in ['id','revision','old_fingerprint','new_fingerprint']}}
   elif recovery and step==9:args={'action':'add','title':'Re-enrolled private SSH','target':info['target']}
   elif recovery and step==10:args={'action':'ssh-exec','id':entry['id'],'command':'printf recovered > recovered; cat recovered'}
   elif recovery and step==11:args={'action':'delete','id':entry['id'],'revision':entry['revision']}
   elif recovery and step==12:args={'action':'ssh-trust'}
   elif recovery and step==13:args={'action':'add','title':'Cancel fixture','target':info['target']}
   else:args={'action':'ssh-exec','id':entry['id'],'command':'printf pending > pending-operation; sleep 30'}
   operation=args.pop('action')
   if operation=='add':
    from urllib.parse import urlparse
    target=urlparse(args['target']);args={'type':'ssh','friendlyname':args['title'],'host':target.hostname,'port':target.port or 22};tool='vault-add'
   elif operation=='ssh-trust':args={};tool='vault-find'
   else:
    tool='vault-'+operation
    args['reference']={'id':args.pop('id'),'revision':args.pop('revision',entry['revision'])}
   tool='vault';args={'action':('find' if operation=='ssh-trust' else operation),**args}
   branches=body['response_format']['json_schema']['schema']['properties']['action']['anyOf']
   branch=next(b for b in branches if b['properties'].get('tool',{}).get('enum')==[tool])
   action={'kind':'tool','tool':tool,'arguments':{k:args.get(k) for k in branch['properties']['arguments']['properties']}}
  else:
   parsed=next(json.loads(m['content']) for m in reversed(messages) if m['role']=='tool')
   states.append(parsed)
   if parsed.get('ok') and 'entry' in parsed.get('data',{}):entry=parsed['data']['entry']
   action={'kind':'reply','message':'SSH-FLOW-COMPLETE-'+str(len(calls)//2)}
  payload=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':action})}}]}).encode()
  self.send_response(200);self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Provider);threading.Thread(target=server.serve_forever,daemon=True).start()
(ROOT/'config/augment.toml').write_text(f'[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\nmodel="offline-ssh-fixture"\n[access]\nlevel=5\n[context]\ncompact_at_characters=450000\n[skill_learning]\nforeground=false\nbackground=false\n')
ids=[re.search(r'^Id\s*=\s*"([^"]+)"',p.read_text(),re.M)[1] for p in (PRODUCT/'mods').glob('*/mod.toml')]
(ROOT/'config/mods.toml').write_text('[mods]\n'+''.join(f'{i}={str(i in ["password-vault-lite","run-command","remember","diagnostics"]).lower()}\n' for i in ids))
master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',24,100,0,0));before=termios.tcgetattr(slave)
def controlling():os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0)
child=subprocess.Popen([NODE,str(PRODUCT/'app/cli.ts')],stdin=slave,stdout=slave,stderr=slave,preexec_fn=controlling,env={**os.environ,'AUGMENT_DATA_DIR':str(ROOT),'TERM':'xterm-256color','NO_COLOR':'1'})
raw=bytearray();checks=[]
def drain(seconds=.1):
 until=time.monotonic()+seconds
 while time.monotonic()<until:
  if select.select([master],[],[],.02)[0]:
   try:raw.extend(os.read(master,65536))
   except OSError as e:
    if e.errno==errno.EIO:return
    raise
def wait(text,label,timeout=15,count=1):
 end=time.monotonic()+timeout
 while raw.count(text.encode())<count and child.poll() is None and time.monotonic()<end:drain(.05)
 assert raw.count(text.encode())>=count,label+': '+repr(raw[-2000:]);checks.append(label)
def send(s):os.write(master,s.encode());drain()
try:
 wait('YOU','actual owner CLI starts');send('save SSH credential\r');wait('Username:','private username form');send('fixture-user\r');wait('Password:','private password form');send(secret+'\r');wait('SSH-FLOW-COMPLETE-1','Agent gets only credential metadata')
 assert entry and entry['revision']==1
 send('use new SSH host\r');wait('SSH-FLOW-COMPLETE-2','unknown host executes without human trust input');assert states[-1]['data']['stdout']=='first-use-no-prompt'
 send('trust SSH host explicitly\r');wait('SSH-FLOW-COMPLETE-3','agent explicit trust without private form');assert states[-1]['data']['status']=='one'
 assert b'Trust this host key?' not in raw;checks.append('no host-trust prompt in real controlling PTY')
 send('do useful SSH command\r');wait('SSH-FLOW-COMPLETE-4','actual Agent dispatch SSH mutation');assert states[-1]['ok'];assert states[-1]['data']['stdout']=='real-ssh-output'
 send('read back remote operation\r');wait('SSH-FLOW-COMPLETE-5','actual Agent dispatch SSH readback');assert states[-1]['ok'];assert states[-1]['data']['stdout']=='private-form-ssh-state';assert (Path(info['service'])/'owner-operation').read_text()=='private-form-ssh-state';checks.append('independent actual service file readback')
 if recovery:
  port=info['target'].rsplit(':',1)[1];service.stdin.close();service.wait(timeout=8)
  service=subprocess.Popen([NODE,str(Path(__file__).with_name('password-vault-ssh-server.ts')),str(PRODUCT),str(ROOT),port],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  info=json.loads(service.stdout.readline())
  send('check changed host\r');wait('SSH-FLOW-COMPLETE-6','changed key stops actual Agent command');assert states[-1]['data']['status']=='host_mismatch';old_id=entry['id']
  send('reset changed login\r');wait('Delete this credential and the old host pin? Type yes:','owner reset form');send('\x03' if os.environ.get('AUGMENT_SSH_PTY_RESET_CANCEL') else 'no\r');wait('SSH-FLOW-COMPLETE-7','owner rejection preserves login and pin');assert states[-1]['data']['status']=='reset_cancelled'
  send('approve reset changed login\r');wait('Delete this credential and the old host pin? Type yes:','owner approves exact reset',count=2);send('yes\r');wait('SSH-FLOW-COMPLETE-8','scoped reset committed');assert states[-1]['data']['status']=='reset_completed'
  send('save replacement login\r');wait('Username:','private re-enrollment username',count=2);send('fixture-user\r');wait('Password:','private re-enrollment password',count=2);send(secret+'\r');wait('SSH-FLOW-COMPLETE-9','new private login saved');assert entry['id']!=old_id
  send('use new login\r');wait('SSH-FLOW-COMPLETE-10','re-enrolled SSH executes without trust prompt');assert states[-1]['data']['stdout']=='recovered';assert (Path(info['service'])/'recovered').read_text()=='recovered'
  send('delete replacement login\r');wait('SSH-FLOW-COMPLETE-11','exact private-add reference deleted');assert states[-1]['data']['verified'] and states[-1]['data']['deleted']
  send('find remaining logins\r');wait('SSH-FLOW-COMPLETE-12','find after delete');assert states[-1]['data']['total']==0
  send('cancel private add\r');wait('Username:','cancel private username',count=3);send('\x03');wait('SSH-FLOW-COMPLETE-13','cancelled add reports no mutation');assert states[-1]['data']['outcome']=='not_applied'
 if os.environ.get('AUGMENT_SSH_PTY_INTERRUPT'):
  send('start SSH command then shutdown\r');end=time.monotonic()+10
  while not (Path(info['service'])/'pending-operation').exists() and time.monotonic()<end:drain(.05)
  assert (Path(info['service'])/'pending-operation').exists();child.send_signal(signal.SIGTERM);child.wait(timeout=8);drain();checks.append('SIGTERM cancels actual in-flight SSH and exits within eight seconds')
 else:send('/exit\r');child.wait(timeout=8);drain();assert child.returncode==0
 assert termios.tcgetattr(slave)==before;checks.append('terminal attributes restored')
 assert secret.encode() not in raw;assert secret not in json.dumps(calls);assert secret not in json.dumps(states)
 for p in ROOT.rglob('*'):
  if p.is_file():assert secret.encode() not in p.read_bytes(),str(p)
 checks.append('no password in provider requests, results, history, diagnostics or terminal capture')
 (RESULTS/'provider-inputs.json').write_text(json.dumps(calls,indent=2)+'\n');(RESULTS/'terminal.bin').write_bytes(raw)
 (RESULTS/'result.json').write_text(json.dumps({'product':str(PRODUCT),'passed':len(checks),'checks':checks,'offlineProviderCalls':len(calls),'states':states,'service':info,'privateFixture':str(ROOT)},indent=2)+'\n')
 print(json.dumps({'passed':len(checks),'offlineProviderCalls':len(calls),'privateFixture':str(ROOT)}))
finally:
 if child.poll() is None:child.terminate();child.wait(timeout=8)
 service.stdin.close();service.wait(timeout=8);assert secret not in service.stderr.read()
 server.shutdown();os.close(master);os.close(slave)
