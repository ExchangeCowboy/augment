"""Explicit isolated OpenSSH/PAM + real password-required sudo acceptance.
Run only on the authorized test host: sudo python3 THIS NODE PRODUCT NEW_RESULTS.
Creates one random fixture OS user, one fixture-only sudo rule and a loopback sshd;
never modifies the owner's SSH/sudo/provider/mod settings. Always tears them down.
"""
import errno,fcntl,http.server,json,os,pty,pwd,re,secrets,select,shutil,signal,socket,struct,subprocess,sys,termios,threading,time
from pathlib import Path
NODE,PRODUCT,RESULTS=sys.argv[1],Path(sys.argv[2]).resolve(),Path(sys.argv[3]).resolve()
assert os.geteuid()==0,'Explicit fixture administration is required'
owner=pwd.getpwnam(os.environ['SUDO_USER']);assert owner.pw_uid!=0
assert not RESULTS.exists(),'Use a new results directory'
RESULTS.mkdir(parents=True,mode=0o700);os.chown(RESULTS,owner.pw_uid,owner.pw_gid)
ROOT=RESULTS/'data';(ROOT/'config').mkdir(parents=True);os.chown(ROOT,owner.pw_uid,owner.pw_gid);os.chown(ROOT/'config',owner.pw_uid,owner.pw_gid)
user='avpi_'+secrets.token_hex(4);home=Path('/home')/user;policy=Path('/etc/sudoers.d')/user
secret='synthetic-private-'+secrets.token_hex(24)
fixture=RESULTS/'sshd';fixture.mkdir(mode=0o700);daemon=None;child=None;server=None;master=None;slave=None;created=False
checks=[];calls=[];states=[];entry=None;raw=bytearray();failure=None
try:
 assert not home.exists() and not policy.exists()
 subprocess.run(['useradd','-m','-d',str(home),'-s','/bin/sh',user],check=True,capture_output=True);created=True
 os.chmod(home,0o755)
 subprocess.run(['chpasswd'],input=(user+':'+secret+'\n').encode(),check=True,capture_output=True)
 # Root commands are fixture-only, not a workaround for an owner account.
 policy.write_text(f'Defaults:{user} timestamp_timeout=0, passwd_tries=1\n{user} ALL=(root) PASSWD: /usr/bin/id, /bin/sh\n');policy.chmod(0o440)
 subprocess.run(['visudo','-cf',str(policy)],check=True,capture_output=True)
 subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-f',str(fixture/'key')],check=True,capture_output=True)
 sock=socket.socket();sock.bind(('127.0.0.1',0));port=sock.getsockname()[1];sock.close()
 config=fixture/'sshd_config';config.write_text(f'Port {port}\nListenAddress 127.0.0.1\nHostKey {fixture}/key\nPidFile {fixture}/pid\nPasswordAuthentication yes\nKbdInteractiveAuthentication no\nAuthenticationMethods password\nPermitRootLogin no\nAuthorizedKeysFile none\nUsePAM yes\nUseDNS no\nAllowUsers {user}\nLogLevel QUIET\n')
 subprocess.run(['/usr/sbin/sshd','-t','-f',str(config)],check=True,capture_output=True)
 daemon=subprocess.Popen(['/usr/sbin/sshd','-D','-e','-f',str(config)],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,start_new_session=True)
 for _ in range(100):
  try:
   with socket.create_connection(('127.0.0.1',port),timeout=.1):break
  except OSError:time.sleep(.02)
 else:raise AssertionError('fixture sshd unavailable')
 target=f'ssh://127.0.0.1:{port}'
 class Provider(http.server.BaseHTTPRequestHandler):
  def log_message(self,*args):pass
  def do_POST(self):
   global entry
   body=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(body)
   messages=json.loads(body['messages'][0]['content'].rsplit('## Current conversation\n\n',1)[1])
   if len(calls)%2:
    step=(len(calls)+1)//2
    if step==1:tool='vault-add';args={'type':'ssh','friendlyname':'Private sudo fixture','host':'127.0.0.1','port':port}
    else:
     tool='vault-ssh-exec';reference={'id':entry['id'],'revision':entry['revision']}
     desc={'reference':reference,'target':target,'channel':'stdin','prompt':{'stream':'stderr','text':'AUGMENT_SUDO:'}}
     command='sudo -S -k -p AUGMENT_SUDO: id -u' if step==2 else 'sudo -S -k -p AUGMENT_SUDO: id -u; printf SECOND: >&2; IFS= read -r p; printf "%s" "$p"'
     args={'reference':reference,'command':command,'private_input':[desc] if step==2 else [desc,{'reference':reference,'target':target,'channel':'stdin','prompt':{'stream':'stderr','text':'SECOND:'}}]}
    branch=next(b for b in body['response_format']['json_schema']['schema']['properties']['action']['anyOf'] if b['properties'].get('tool',{}).get('enum')==[tool])
    action={'kind':'tool','tool':tool,'arguments':{k:args.get(k) for k in branch['properties']['arguments']['properties']}}
   else:
    parsed=next(json.loads(m['content']) for m in reversed(messages) if m['role']=='tool');states.append(parsed)
    if parsed.get('ok') and 'entry' in parsed.get('data',{}):entry=parsed['data']['entry']
    action={'kind':'reply','message':'PRIVATE-INPUT-COMPLETE-'+str(len(calls)//2)}
   payload=json.dumps({'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'action':action})}}]}).encode()
   self.send_response(200);self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload)
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Provider);threading.Thread(target=server.serve_forever,daemon=True).start()
 (ROOT/'config/augment.toml').write_text(f'[onboarding]\nfirst_run=false\n[provider]\ntype="openai-compatible"\nbase_url="http://127.0.0.1:{server.server_port}/v1"\nmodel="offline-private-input-fixture"\n[access]\nlevel=5\n[context]\ncompact_at_characters=450000\n[skill_learning]\nforeground=false\nbackground=false\n')
 ids=[re.search(r'^Id\s*=\s*"([^"]+)"',p.read_text(),re.M)[1] for p in (PRODUCT/'mods').glob('*/mod.toml')]
 (ROOT/'config/mods.toml').write_text('[mods]\n'+''.join(f'{i}={str(i in ["password-vault-lite","run-command","remember","diagnostics"]).lower()}\n' for i in ids))
 for p in (ROOT/'config').iterdir():os.chown(p,owner.pw_uid,owner.pw_gid)
 master,slave=pty.openpty();os.fchown(slave,owner.pw_uid,owner.pw_gid);fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',30,120,0,0));before=termios.tcgetattr(slave)
 def controlling():
  os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0);os.initgroups(owner.pw_name,owner.pw_gid);os.setgid(owner.pw_gid);os.setuid(owner.pw_uid)
 child=subprocess.Popen([NODE,str(PRODUCT/'app/cli.ts')],stdin=slave,stdout=slave,stderr=slave,preexec_fn=controlling,cwd=owner.pw_dir,env={**os.environ,'HOME':owner.pw_dir,'USER':owner.pw_name,'AUGMENT_DATA_DIR':str(ROOT),'TERM':'xterm-256color','NO_COLOR':'1'})
 def drain(seconds=.1):
  until=time.monotonic()+seconds
  while time.monotonic()<until:
   if select.select([master],[],[],.02)[0]:
    try:raw.extend(os.read(master,65536))
    except OSError as e:
     if e.errno==errno.EIO:return
     raise
 def wait(text,timeout=30):
  end=time.monotonic()+timeout
  while text.encode() not in raw and child.poll() is None and time.monotonic()<end:drain(.05)
  assert text.encode() in raw,'Expected private fixture state not reached: '+text
 def send(text):os.write(master,text.encode());drain()
 wait('YOU');send('save fixture login\r');wait('Username:');send(user+'\r');wait('Password:');send(secret+'\r');wait('PRIVATE-INPUT-COMPLETE-1');assert entry and entry['revision']==1;checks.append('private controlling-terminal Lite credential entry')
 send('verify privileged UID\r');wait('PRIVATE-INPUT-COMPLETE-2');assert states[-1]['ok'] and states[-1]['data']['stdout']=='0\n';checks.append('actual Agent provider/tool SSH dispatch runs password-required sudo')
 send('supply subsequent private input\r');wait('PRIVATE-INPUT-COMPLETE-3');assert states[-1]['ok'] and states[-1]['data']['stdout']=='0\n[redacted]';checks.append('same-invocation second prompt and secret reflection redaction')
 send('/exit\r');child.wait(timeout=10);drain();assert child.returncode==0;assert termios.tcgetattr(slave)==before;checks.append('normal exit and terminal modes restored')
 # Reuse privately entered entry, actual OpenSSH endpoint and OS account.
 native=subprocess.run(['runuser','-u',owner.pw_name,'--',NODE,str(Path(__file__).with_name('private-process-input-native.ts')),str(PRODUCT),str(ROOT),str(RESULTS)],input=json.dumps({'target':target,'user':user,'home':str(home),'owner':owner.pw_name}).encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=90,env={**os.environ,'TMPDIR':str(RESULTS),'HOME':owner.pw_dir})
 for capture in [raw,json.dumps(calls).encode(),json.dumps(states).encode(),native.stdout,native.stderr]:assert secret.encode() not in capture,'Secret leak in captured boundary'
 for p in ROOT.rglob('*'):
  if p.is_file():assert secret.encode() not in p.read_bytes(),'Secret leak in runtime file'
 checks.append('no private password in actual provider requests, transcript, diagnostics, observer, stdout/stderr or terminal')
 (RESULTS/'native.log').write_bytes(native.stdout+native.stderr);assert native.returncode==0,'Native private-input acceptance failed; inspect safe native.log'
 (RESULTS/'provider-inputs.json').write_text(json.dumps(calls,indent=2)+'\n');(RESULTS/'terminal.bin').write_bytes(raw)
 (RESULTS/'result.json').write_text(json.dumps({'passed':len(checks),'checks':checks,'offlineProviderCalls':len(calls),'states':states,'synthetic':True,'realOpenSSH':True,'realPasswordSudo':True},indent=2)+'\n')
 print(json.dumps({'passed':len(checks),'offlineProviderCalls':len(calls),'nativeExit':native.returncode}))
except BaseException as error:
 failure=error
 print('PRIVATE-INPUT-FIXTURE-FAILED: '+type(error).__name__,file=sys.stderr)
 # Preserve only leak-checked captures, never echo terminal/private payloads.
 if secret.encode() not in raw:(RESULTS/'failed-terminal.bin').write_bytes(raw)
finally:
 if child and child.poll() is None:child.terminate();child.wait(timeout=10)
 if daemon and daemon.poll() is None:os.killpg(daemon.pid,signal.SIGTERM);daemon.wait(timeout=10)
 if server:server.shutdown()
 if master is not None:os.close(master)
 if slave is not None:os.close(slave)
 if created:
  subprocess.run(['pkill','-KILL','-u',user],capture_output=True)
  policy.unlink(missing_ok=True)
  subprocess.run(['userdel','-r',user],check=True,capture_output=True)
 shutil.rmtree(fixture,ignore_errors=True)
 assert not policy.exists() and not home.exists(),'fixture cleanup incomplete'
 cleanup={'accountRemoved':created,'fixturePolicyAbsent':not policy.exists(),'fixtureHomeAbsent':not home.exists(),'sshdStopped':not daemon or daemon.poll() is not None,'ownerSettingsUntouched':True}
 (RESULTS/'cleanup.json').write_text(json.dumps(cleanup,indent=2)+'\n');print(json.dumps(cleanup))
 if failure:sys.exit(1)
