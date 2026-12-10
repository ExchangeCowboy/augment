"""Real CLI resets; isolated synthetic roots and real controlling PTYs only."""
import unittest,tempfile,os,subprocess,pty,fcntl,termios,select,time,json,sqlite3
from pathlib import Path
PRODUCT=Path(os.environ.get('AUGMENT_RESET_PRODUCT',Path(__file__).resolve().parents[2]))
NODE=os.environ.get('AUGMENT_TEST_NODE','node')
class ResetTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(dir=os.environ['TMPDIR'],prefix='reset-cli-');self.base=Path(self.tmp.name);self.root=self.base/'data';self.home=self.base/'home';self.home.mkdir()
  self.env={**os.environ,'HOME':str(self.home),'AUGMENT_DATA_DIR':str(self.root),'TMPDIR':str(self.base)}
  for d in ['config/webui-auth','identity','memory/webui','skills/custom/owner','data/cortex','data/password-vault','data/a2a','data/teach-agent','workspace','backup','app/metrics','app/temp']: (self.root/d).mkdir(parents=True,exist_ok=True)
  self.keep={'config/augment.toml':'agent_name="Owner"\n[access]\nlevel=2\n[onboarding]\nfirst_run=false\n','config/mods.toml':'[mods]\nload-skill=false\n','config/webui-auth/credential.json':'synthetic credential','data/password-vault/key':'synthetic key','backup/keep':'backup bytes','memory/webui/widgets.json':'{"fixture":"layout"}','memory/webui/effects.json':'{"fixture":"effects"}'}
  self.remove={'identity/soul.md':'# Owner soul\n','identity/extra.md':'owner extra','skills/custom/owner/SKILL.md':'owner skill','data/cortex/notes.md':'owner cortex','data/a2a/a2a.db':'synthetic a2a','data/teach-agent/teach.db':'synthetic teaching','workspace/file':'workspace bytes','memory/webui/chat.json':'synthetic draft','app/metrics/turn.json':'synthetic metrics','memory/mainmemory.db':'synthetic db','memory/corememory.md':'synthetic foreground memory','memory/unfinished.md':'synthetic pending work','memory/skill-learning.db':'synthetic review'}
  for p,v in {**self.keep,**self.remove}.items():(self.root/p).write_text(v)
  for db in ['mainmemory.db','skill-learning.db']:
   for s in ['-wal','-shm','-journal']:(self.root/'memory'/str(db+s)).write_text('synthetic sidecar')
 def tearDown(self):self.tmp.cleanup()
 def runcli(self,scope,answer=None):
  args=[NODE,str(PRODUCT/'app/cli.ts'),'reset',scope]
  if answer is None:
   r=subprocess.run(args,input='',env=self.env,capture_output=True,text=True,timeout=10);return r.returncode,r.stdout+r.stderr
  master,slave=pty.openpty()
  def controlling():os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0)
  p=subprocess.Popen(args,stdin=slave,stdout=slave,stderr=slave,env=self.env,preexec_fn=controlling,cwd=self.base);raw=b'';sent=False
  try:
   end=time.monotonic()+12
   while time.monotonic()<end:
    if select.select([master],[],[],.05)[0]:
     try:raw+=os.read(master,65536)
     except OSError:break
    if b'Type reset ' in raw and not sent:os.write(master,answer.encode()+b'\n');sent=True
    if p.poll() is not None:break
   p.wait(timeout=2);return p.returncode,raw.decode(errors='replace')
  finally:
   if p.poll() is None:p.kill();p.wait()
   os.close(master);os.close(slave)
 def preserved(self):
  for p,v in self.keep.items():self.assertEqual((self.root/p).read_text(),v,p)
 def test_memory_exact_scope_and_sidecars(self):
  code,out=self.runcli('memory','reset memory');self.assertEqual(code,0,out)
  for p in ['memory/mainmemory.db','memory/corememory.md','memory/unfinished.md','memory/skill-learning.db','skills/custom','data/cortex']:
   self.assertFalse((self.root/p).exists(),p)
  self.assertFalse(list((self.root/'memory').glob('*.db*')))
  for p in ['identity/soul.md','workspace/file','memory/webui/chat.json','app/metrics/turn.json','data/a2a/a2a.db']:self.assertTrue((self.root/p).exists(),p)
  self.preserved()
 def test_identity_restores_stock_only(self):
  code,out=self.runcli('identity','reset identity');self.assertEqual(code,0,out)
  self.assertFalse((self.root/'identity/extra.md').exists());self.assertEqual((self.root/'identity/soul.md').read_bytes(),(PRODUCT/'identity/soul.md').read_bytes());self.assertTrue((self.root/'memory/mainmemory.db').exists());self.preserved()
 def test_all_clears_workspace_and_a2a_not_credentials_settings_or_backup(self):
  outside=self.base/'outside';outside.mkdir();(outside/'keep').write_text('outside untouched');(self.root/'workspace/link').symlink_to(outside,target_is_directory=True)
  code,out=self.runcli('all','reset all');self.assertEqual(code,0,out)
  for p in ['workspace/file','workspace/link','data/a2a','data/teach-agent','memory/webui/chat.json','app/metrics/turn.json']:self.assertFalse((self.root/p).exists(),p)
  self.assertEqual((outside/'keep').read_text(),'outside untouched');self.preserved()
 def test_no_unattended_or_unconfirmed_reset(self):
  for scope,answer in [('all',None),('all','no'),('nonsense','reset nonsense')]:
   code,out=self.runcli(scope,answer);self.assertTrue((self.root/'workspace/file').exists(),out)
   if answer is None or scope=='nonsense':self.assertNotEqual(code,0,out)
  self.preserved()
 def test_external_workspace_root_refused_before_deletion(self):
  import shutil
  shutil.rmtree(self.root/'workspace');outside=self.base/'outside';outside.mkdir();(outside/'keep').write_text('keep');(self.root/'workspace').symlink_to(outside,target_is_directory=True)
  code,out=self.runcli('all','reset all');self.assertNotEqual(code,0,out);self.assertTrue((self.root/'memory/mainmemory.db').exists());self.assertEqual((outside/'keep').read_text(),'keep')
 def test_live_consumer_is_refused_without_signalling(self):
  child=subprocess.Popen([NODE,'--input-type=module','-e',f'import {{gracefulChat}} from {json.dumps(str(PRODUCT/"app/update-lifecycle.ts"))};const c=gracefulChat(process.argv[1]);console.log("ready");setInterval(()=>{{}},1000);',str(self.root)],env=self.env,stdout=subprocess.PIPE,text=True)
  try:
   self.assertEqual(child.stdout.readline().strip(),'ready');code,out=self.runcli('all','reset all');self.assertNotEqual(code,0,out);self.assertIsNone(child.poll());self.assertTrue((self.root/'workspace/file').exists())
  finally:child.kill();child.wait();child.stdout.close()
 def test_real_sqlite_wal_family_removed_only_when_offline(self):
  import shutil
  for suffix in ['', '-wal','-shm','-journal']:(self.root/'memory'/('mainmemory.db'+suffix)).unlink(missing_ok=True)
  seed=self.base/'seed.db';db=sqlite3.connect(seed);db.execute('PRAGMA journal_mode=WAL');db.execute('PRAGMA wal_autocheckpoint=0');db.execute('CREATE TABLE messages(id INTEGER,body TEXT)');db.execute('INSERT INTO messages VALUES (1,"synthetic pending WAL row")');db.commit()
  for suffix in ['', '-wal','-shm']:shutil.copyfile(str(seed)+suffix,str(self.root/'memory/mainmemory.db')+suffix)
  db.close()
  readonly=sqlite3.connect('file:'+str(self.root/'memory/mainmemory.db')+'?mode=ro',uri=True);self.assertEqual(readonly.execute('SELECT count(*) FROM messages').fetchone()[0],1);readonly.close()
  code,out=self.runcli('memory','reset memory');self.assertEqual(code,0,out);self.assertFalse(list((self.root/'memory').glob('mainmemory.db*')));self.preserved()
 def test_live_sqlite_handle_refused_without_removing_database_or_sidecars(self):
  (self.root/'memory/mainmemory.db').unlink();db=sqlite3.connect(self.root/'memory/mainmemory.db');db.execute('PRAGMA journal_mode=WAL');db.execute('CREATE TABLE messages(id INTEGER)');db.commit()
  try:
   code,out=self.runcli('memory','reset memory');self.assertNotEqual(code,0,out);self.assertTrue((self.root/'memory/mainmemory.db').exists());self.assertEqual(db.execute('SELECT count(*) FROM messages').fetchone()[0],0)
  finally:db.close()
 def test_selected_data_root_maintenance_admission_is_respected(self):
  code=f'import sys,time;sys.path.insert(0,{str(PRODUCT/"app")!r});from backup import admission;from pathlib import Path\nwith admission(Path(sys.argv[1])):\n print("ready",flush=True);time.sleep(20)'
  child=subprocess.Popen(['/usr/bin/python3','-c',code,str(self.root)],env=self.env,stdout=subprocess.PIPE,text=True)
  try:
   self.assertEqual(child.stdout.readline().strip(),'ready');result,out=self.runcli('all','reset all');self.assertNotEqual(result,0,out);self.assertTrue((self.root/'workspace/file').exists());self.assertIsNone(child.poll())
  finally:child.terminate();child.wait();child.stdout.close()
 def test_abandoned_owner_lease_is_not_removed_or_bypassed(self):
  db=sqlite3.connect(self.root/'app/temp/a2a-sessions.db');db.executescript('CREATE TABLE owners(id TEXT PRIMARY KEY);CREATE TABLE worker(id INTEGER PRIMARY KEY,policy TEXT);INSERT INTO owners VALUES ("uncertain-owner");');db.commit();db.close()
  code,out=self.runcli('memory','reset memory');self.assertNotEqual(code,0,out);self.assertTrue((self.root/'memory/mainmemory.db').exists());db=sqlite3.connect(self.root/'app/temp/a2a-sessions.db');self.assertEqual(db.execute('SELECT count(*) FROM owners').fetchone()[0],1);db.close()
if __name__=='__main__':unittest.main()
