"""Actual in-place installer PTY regression; no auth/model/service calls."""
import sys, shutil, tempfile, os
from pathlib import Path
root=Path(__file__).resolve().parents[3]
sys.path.insert(0,str(root/'testing/results/installer'))
from pty_harness import Terminal, env_for, configure, NODE
with tempfile.TemporaryDirectory(prefix='installer-inplace-') as directory:
 product=Path(directory)
 for name in ['app','tools','Mods','config','identity','skills']:
  shutil.copytree(root/'code'/name,product/name,ignore=shutil.ignore_patterns('node_modules','logs','temp','runtime','__pycache__'))
 (product/'node_modules').symlink_to(root/'code/node_modules',target_is_directory=True)
 (product/'memory').mkdir();shutil.copy2(root/'code/memory/memory.md',product/'memory/memory.md')
 (product/'home').mkdir()
 stock=len(sys.argv)>1 and sys.argv[1]=='stock'
 expected=[('dream',True),('run_command',True),('cortex',False),('a2a',False)] if stock else [('dream',False),('run_command',False),('cortex',True),('a2a',True)]
 before={}
 if not stock:
  for name,enabled in expected:
   file=product/f'config/{name}.toml'
   import re
   file.write_text('# Owner comment retained\n'+re.sub(r'(?m)^enabled\s*=\s*(true|false)',f'enabled = {str(enabled).lower()}',file.read_text()))
   before[name]=file.read_bytes()
 t=Terminal([NODE+'/node',str(product/'app/install.ts')],env_for(product),product/'pty.log')
 try:
  configure(t)
  t.expect(r'Run Augment as a service\? \(Y/n\)')
  for name,enabled in expected:
   text=(product/f'config/{name}.toml').read_text()
   assert f'enabled = {str(enabled).lower()}' in text,(name,text,t.text)
   if not stock:assert (product/f'config/{name}.toml').read_bytes()==before[name],name
  print('In-place stock defaults verified' if stock else 'In-place modified config bytes preserved after accepting defaults and Save=yes')
 finally:t.close()
