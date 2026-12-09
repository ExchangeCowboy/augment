"""Exercise exact extracted CLI, owner confirmation and installed Agent dispatch."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import pty
import select
import shutil
import sqlite3
import subprocess
import tarfile
import time

p=argparse.ArgumentParser();p.add_argument('--archive',required=True,type=Path);p.add_argument('--work',required=True,type=Path);p.add_argument('--node',required=True,type=Path);a=p.parse_args();a.work.mkdir(parents=True,exist_ok=False)
checks=[]
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def setup(label):
 home=a.work/label;home.mkdir(mode=0o700)
 with tarfile.open(a.archive) as t:t.extractall(home,filter='data')
 root=home/'augment';root.rename(home/'.augment');root=home/'.augment'
 for name in ['workspace','memory','app/temp']:(root/name).mkdir(parents=True,exist_ok=True)
 (root/'config/augment.toml').write_text('[access]\nlevel=3\n')
 (root/'identity/soul.md').write_text('Name: FixtureAgent\nA synthetic test identity.\n')
 (root/'workspace/owner.txt').write_text('synthetic owner belongings\n')
 (root/'skills/custom/probe/assets').mkdir(parents=True);(root/'skills/custom/probe/assets/file.txt').write_text('supporting file\n')
 env={**os.environ,'HOME':str(home),'PATH':str(a.node.parent)+':'+os.environ['PATH'],'PYTHONDONTWRITEBYTECODE':'1'};env.pop('AUGMENT_DATA_DIR',None)
 return home,root,env

def run(root,env,*args):
 done=subprocess.run([str(a.node),str(root/'app/cli.ts'),*args],cwd=a.work,env=env,capture_output=True,text=True,timeout=180)
 assert done.returncode==0,(args,done.stdout,done.stderr)
 return done.stdout

home,root,env=setup('cli-home');before=sha(root/'app/cli.ts');out=run(root,env,'backup');(a.work/'cli-backup.txt').write_text(out)
folder=next(p for p in (root/'backup').iterdir() if p.is_dir());assert folder.name.startswith('FixtureAgent-')
assert (folder/'app/node_modules/smol-toml/package.json').is_file();assert (folder/'mods/vault/mod.toml').is_file();assert not (folder/'Mods').exists()
assert (folder/'skills/custom/probe/assets/file.txt').read_text()=='supporting file\n';checks.append('real extracted CLI backs up complete code/dependencies/mods/custom supporting files to default collection')
(root/'workspace/owner.txt').write_text('changed after backup\n')
# Actual owner prompt: no direct confirmed-engine shortcut.
master,slave=pty.openpty();proc=subprocess.Popen([str(a.node),str(root/'app/cli.ts'),'restore',str(folder)],cwd=a.work,env=env,stdin=slave,stdout=slave,stderr=slave);os.close(slave);output=b'';sent=False;end=time.monotonic()+180
try:
 while time.monotonic()<end:
  ready,_,_=select.select([master],[],[],.1)
  if ready:
   try:chunk=os.read(master,65536)
   except OSError:break
   if not chunk:break
   output+=chunk
   if b'[y/N]' in output and not sent:os.write(master,b'y\n');sent=True
  if proc.poll() is not None and not ready:break
 assert sent,'owner prompt not seen';assert proc.wait(timeout=5)==0,output.decode(errors='replace')
finally:
 os.close(master)
 if proc.poll() is None:proc.kill();proc.wait()
(a.work/'cli-restore-pty.txt').write_bytes(output);assert (root/'workspace/owner.txt').read_text()=='synthetic owner belongings\n';assert sha(root/'app/cli.ts')==before;assert folder.is_dir();assert not (root/'backup').is_symlink()
assert list(home.glob('.augment-restore-*/rollback/workspace/owner.txt'))[0].read_text()=='changed after backup\n';checks.append('real interactive owner-confirmed restore preserves collection and rollback; backed code/data restored; fresh CLI launches')
assert 'augment backup' in run(root,env,'--help')
# A genuine vault round trip is proved with the real installed crypto/store API.
home2,root2,env2=setup('agent-home');helper=a.work/'installed-agent.mjs'
helper.write_text('''import {pathToFileURL} from 'node:url';import {join} from 'node:path';import {writeFile,readFile} from 'node:fs/promises';import assert from 'node:assert/strict';
const root=process.argv[2],load=p=>import(pathToFileURL(join(root,p)).href);
const {Tools}=await load('app/tools.ts'),{Skills}=await load('app/skills.ts'),{Agent}=await load('app/agent.ts'),{Vault}=await load('mods/vault/store.ts');
const vault=new Vault(root),entry=vault.save({title:'synthetic',target:'https://example.test',username:'owner',password:'synthetic-vault-secret'});vault.close();
await writeFile(join(root,'config/mods.toml'),'[mods]\\nrun-command=true\\nvault=true\\nremember=false\\ndiagnostics=false\\ncortex=false\\ndream=false\\nweb=false\\nclock=false\\nload-skill=false\\nskill-management=false\\nedit-file=false\\nupdate-user=false\\nupdate-soul=false\\n');
const tools=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills/.revisions')),cwd:join(root,'workspace')});
assert.equal(tools.specs().some(v=>v.name==='backup'),false);let step=0,result;const execute=tools.execute.bind(tools);tools.execute=async(name,args)=>{const value=await execute(name,args);if(args.command)result=value;return value;};
const agent=new Agent({tools,personality:'Isolated test agent',maxSteps:3,provider:{async next(){return step++===0?{kind:'tool',tool:'run-command',arguments:{command:'augment backup',background:true}}:{kind:'reply',message:'Backup started; chat remains open.'};}}});
assert.equal(await agent.run('Back yourself up.'),'Backup started; chat remains open.');assert.equal(result.ok,true,result.error);assert.equal(result.data.state,'queued');const id=result.data.id;
assert.equal(await agent.run('Continue talking without repeating the backup.'),'Backup started; chat remains open.');
let final;for(let i=0;i<1800;i++){const status=await tools.execute('run-command',{operation:'status',job_id:id});assert.equal(status.ok,true,status.error);if(!['queued','running'].includes(status.data.state)){final=status.data;break;}await new Promise(r=>setTimeout(r,100));}
assert.equal(final?.state,'succeeded',JSON.stringify(final));const path=final.result.stdout.trim().split('\\n').findLast(line=>line.startsWith('/'));assert.ok(path);const backupVault=new Vault(path);assert.equal(backupVault.get(entry.id).title,'synthetic');backupVault.use(entry.id,c=>assert.equal(c.password,'synthetic-vault-secret'));backupVault.close();
console.log(JSON.stringify({agentReply:'Backup started; chat remains open.',jobId:id,terminalState:final.state,backup:path,vaultRoundTrip:true,provider:'explicit offline deterministic fixture; no live model'}));
''')
done=subprocess.run([str(a.node),str(helper),str(root2)],cwd=a.work,env=env2,capture_output=True,text=True,timeout=180);(a.work/'installed-agent.stdout').write_text(done.stdout);(a.work/'installed-agent.stderr').write_text(done.stderr);assert done.returncode==0,(done.stdout,done.stderr)
result=json.loads(done.stdout.strip().split('\n')[-1]);assert result['vaultRoundTrip'];assert 'synthetic-vault-secret' not in done.stdout+done.stderr;checks.append('actual installed Agent and tool registry dispatch back up self without deadlock; copied vault/key decrypt matching credentials without outputting them')
(a.work/'result.json').write_text(json.dumps(dict(archive=str(a.archive),archiveSha256=sha(a.archive),checks=checks,agent=result,liveModel=False),indent=2)+'\n');print(json.dumps(dict(checks=checks,work=str(a.work)),indent=2))
