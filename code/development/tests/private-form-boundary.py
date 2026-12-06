"""Actual PTY capability boundaries; no credentials or provider are involved."""
import unittest,os,pty,fcntl,termios,subprocess,select,time,json
from pathlib import Path
PRODUCT=Path(os.environ.get('AUGMENT_VAULT_PRODUCT',Path(__file__).resolve().parents[2]))
NODE=os.environ.get('AUGMENT_TEST_NODE','node')
class BoundaryTests(unittest.TestCase):
 def runform(self,controlling,setup_failure=False):
  master,slave=pty.openpty();before=termios.tcgetattr(slave)
  setup="const {ReadStream}=await import('node:tty');ReadStream.prototype.setRawMode=function(){throw Error('PRIVATE_SETUP_PAYLOAD')};" if setup_failure else ''
  code=setup+f"const {{privateForm}}=await import({json.dumps(str(PRODUCT/'mods/password-vault/private-form.ts'))});try{{await privateForm('Synthetic','process://local');process.exitCode=2;}}catch(e){{console.log(JSON.stringify({{code:e.code,message:e.message}}));}}"
  def session():
   os.setsid()
   if controlling:fcntl.ioctl(slave,termios.TIOCSCTTY,0)
  child=subprocess.Popen([NODE,'--input-type=module','-e',code],stdin=slave,stdout=slave,stderr=slave,preexec_fn=session);raw=b''
  try:
   end=time.monotonic()+8
   while time.monotonic()<end:
    if select.select([master],[],[],.05)[0]:
     try:raw+=os.read(master,65536)
     except OSError:break
    if child.poll() is not None:break
   child.wait(timeout=2);self.assertEqual(child.returncode,0,raw);self.assertIn(b'PRIVATE_ENTRY_UNAVAILABLE',raw);self.assertNotIn(b'PRIVATE_SETUP_PAYLOAD',raw);self.assertEqual(termios.tcgetattr(slave),before);self.assertNotIn(b'Username:',raw)
  finally:
   if child.poll() is None:child.kill();child.wait()
   os.close(master);os.close(slave)
 def test_tty_stdout_without_controlling_terminal(self):self.runform(False)
 def test_controlling_terminal_setup_failure_restores_attributes(self):self.runform(True,True)
if __name__=='__main__':unittest.main()
