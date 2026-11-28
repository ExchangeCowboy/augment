"""Real CLI/Agent offline HTTP reproduction; synthetic owner files only."""
import errno,fcntl,http.server,json,os,pty,select,struct,subprocess,sys,termios,threading,time,re
from pathlib import Path
NODE,PRODUCT,OUT=sys.argv[1],Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve()
OUT.mkdir(parents=True,exist_ok=True);root=OUT/'data';(root/'config').mkdir(parents=True,exist_ok=True)
file=root/'skills/skill-catalog-smoke-test/SKILL.md'
content='---\nname: skill-catalog-smoke-test\ndescription: Synthetic procedure\n---\n\nCheck actual output.\n'
def action(tool,**args):return {'kind':'tool','tool':tool,'arguments':args}
def update(a,b):return action('edit-file',patch=f'*** Begin Patch\n*** Update File: {file}\n@@\n-{a}\n+{b}\n*** End Patch')
sequence=[action('load-skill',name='skill-management'),action('run-command',command=f'test -d {root}/skills'),action('edit-file',patch=f'*** Begin Patch\n*** Add File: {file}\n'+''.join('+'+s+'\n' for s in content.rstrip().split('\n'))+'*** End Patch'),action('load-skill',name='skill-catalog-smoke-test'),update('Check actual output.','Check actual output twice.'),action('load-skill',name='skill-catalog-smoke-test'),update('name: skill-catalog-smoke-test','name: different-name')]
repair=[action('load-skill',name='skill-catalog-smoke-test'),update('name: different-name','name: skill-catalog-smoke-test'),action('load-skill',name='skill-catalog-smoke-test')]
calls=[];counts={};errors=[];checks=[]
class Provider(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  try:
   body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(body)
   system=body['messages'][0]['content'];history=json.loads(system.rsplit('## Current conversation\n\n',1)[1]);owner=next(m['content'] for m in reversed(history) if m['role']=='user');n=counts.get(owner,0);counts[owner]=n+1
   if history[-1]['role']=='tool':
    result=json.loads(history[-1]['content']);expected_bad=owner=='repair' and n==1
    assert result['ok'] is not expected_bad,result
   if file.exists() and 'name: different-name' in file.read_text():
    instructions=system.split('## Current conversation\n\n',1)[0]
    assert 'Invalid owner skills' in instructions and str(file) in instructions and 'folder and frontmatter name disagree' in instructions
   queue=sequence if owner=='find flaws' else repair if owner=='repair' else []
   selected=queue[n] if n<len(queue) else {'kind':'reply','message':'RECOVERED-'+owner}
   if selected['kind']=='tool':
    branches=body['response_format']['json_schema']['schema']['properties']['action']['anyOf'];branch=next(b for b in branches if b['properties'].get('tool',{}).get('enum')==[selected['tool']]);selected['arguments']={k:selected['arguments'].get(k) for k in branch['properties']['arguments']['properties']}
   data=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':selected})}}]}).encode()
  except BaseException as e:
   errors.append(repr(e));data=b'{}'
  self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Provider);threading.Thread(target=server.serve_forever,daemon=True).start()
(root/'config/augment.toml').write_text(f'[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\nmodel="offline-skill-recovery"\n[access]\nlevel=5\n')
ids=[re.search(r'^Id\s*=\s*"([^"]+)"',p.read_text(),re.M)[1] for p in (PRODUCT/'mods').glob('*/mod.toml')]
(root/'config/mods.toml').write_text('[mods]\n'+''.join(f'{i}={str(i in ["load-skill","skill-management","edit-file","run-command"]).lower()}\n' for i in ids))
def session(index,messages):
 master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',28,110,0,0));before=termios.tcgetattr(slave)
 def controlling():os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0)
 child=subprocess.Popen([NODE,str(PRODUCT/'app/cli.ts')],stdin=slave,stdout=slave,stderr=slave,preexec_fn=controlling,env={**os.environ,'AUGMENT_DATA_DIR':str(root),'TERM':'xterm-256color','NO_COLOR':'1'})
 raw=bytearray()
 def drain():
  if select.select([master],[],[],.05)[0]:
   try:raw.extend(os.read(master,65536))
   except OSError as e:
    if e.errno!=errno.EIO:raise
 def wait(text):
  end=time.monotonic()+15
  while text.encode() not in raw and child.poll() is None and time.monotonic()<end:drain()
  assert text.encode() in raw,(text,errors,raw[-2500:]);checks.append(text)
 try:
  wait('YOU')
  for message in messages:
   os.write(master,(message+'\r').encode());wait('RECOVERED-'+message)
   if message!='repair':assert 'name: different-name' in file.read_text()
  os.write(master,b'/exit\r');child.wait(timeout=8);drain();assert child.returncode==0;assert termios.tcgetattr(slave)==before;checks.append('clean exit '+str(index))
 finally:
  (OUT/f'session-{index}.ansi').write_bytes(raw)
  if child.poll() is None:child.kill();child.wait()
  os.close(master);os.close(slave)
try:
 session(1,['find flaws','WOO HOO!!! We got an error! Be right back!','hello']);invalid=file.read_bytes()
 session(2,['fresh hello']);assert file.read_bytes()==invalid;checks.append('fresh CLI preserves invalid file and chats')
 session(3,['repair']);assert 'name: skill-catalog-smoke-test' in file.read_text();assert not errors
 assert len(calls)==15,len(calls)
 result={'product':str(PRODUCT),'passed':len(checks),'checks':checks,'offlineProviderCalls':len(calls),'synthetic':True,'errors':errors}
 (OUT/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
finally:
 (OUT/'provider-requests.json').write_text(json.dumps(calls,indent=2)+'\n');server.shutdown();server.server_close()
