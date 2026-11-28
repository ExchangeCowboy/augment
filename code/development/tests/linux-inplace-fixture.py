"""Actual native harness registration: stock/modified defaults, no auth/model/service."""
import sys, shutil, tempfile, os, json
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'distribution'))
from exercise_config import Terminal
source=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='installer-inplace-') as directory:
 home=Path(directory);product=home/'.augment';product.mkdir()
 for name in ['app','tools','mods','config','identity','skills']:
  shutil.copytree(source/name,product/name,ignore=shutil.ignore_patterns('node_modules','logs','temp','runtime','__pycache__','.shipped-guides.json'))
 (product/'node_modules').symlink_to(source/'node_modules',target_is_directory=True)
 stock=len(sys.argv)>1 and sys.argv[1]=='stock'
 if not stock:
  for name,value in [('dream',False),('cortex',False)]:
   file=product/f'config/{name}.toml'
   file.write_text('# Owner comment retained\nenabled = '+str(value).lower()+'\n')
 before={p.name:p.read_bytes() for p in (product/'config').glob('*.toml')}
 env={**os.environ,'HOME':str(home),'XDG_CONFIG_HOME':str(home/'.config')};env.pop('AUGMENT_DATA_DIR',None)
 t=Terminal([shutil.which('node'),product/'app/install.ts'],env)
 output=t.finish()
 assert (product/'.augment-installation.json').is_file()
 assert (home/'.local/bin/augment').is_file()
 for name,data in before.items():assert (product/'config'/name).read_bytes()==data,name
 assert not (home/'.config/systemd/user/augment.service').exists()
 assert not (product/'memory').exists()
 assert 'Provider' not in output and 'service?' not in output
 print('Native harness registers PATH and ownership without changing '+('stock' if stock else 'owner-modified')+' configuration or contacting providers/services')
