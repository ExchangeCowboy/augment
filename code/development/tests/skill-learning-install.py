#!/usr/bin/env python3
"""Exercise exact stock bootstrap fresh -> genuine previous-build update -> repeat locally."""
import sys,os,json,shutil,subprocess,threading,importlib.util,hashlib,tomllib
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
node,repo,old_archive,new_archive,work=map(Path,sys.argv[1:6]);work.mkdir(parents=True,exist_ok=False)
sys.path.insert(0,str(repo/'code/development/distribution'))
from exercise_config import Terminal
from prepare import prepare
origin='http://127.0.0.1:9007';old=work/'old-payload';new=work/'new-payload';prepare(old_archive,old,origin);prepare(new_archive,new,origin)
seam=work/'route';seam.mkdir();home=work/'home';home.mkdir();(home/'run').mkdir();checks=[];servers=[]
for name in ('systemctl','loginctl','systemd-analyze'):
 shutil.copy2(repo/'code/development/distribution/injected_manager.py',seam/name);(seam/name).chmod(0o700)
env=dict(os.environ,HOME=str(home),XDG_CONFIG_HOME=str(home/'.config'),XDG_RUNTIME_DIR=str(home/'run'),AUGMENT_TEST_MANAGER_HOME=str(home),AUGMENT_TEST_REAL_ANALYZE=shutil.which('systemd-analyze'),PATH=str(seam)+':'+str(node.parent)+':'+os.environ['PATH'],TERM='xterm-256color')
for k in ('AUGMENT_DATA_DIR','NODE_OPTIONS','AUGMENT_PREPARE_ONLY','AUGMENT_CODEX_BIN'):env.pop(k,None)
def serve(payload):
 spec=importlib.util.spec_from_file_location('learning_payload',payload/'serve.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);s=ThreadingHTTPServer(('127.0.0.1',0),m.Handler);s.root=payload;t=threading.Thread(target=s.serve_forever,daemon=True);t.start();servers.append((s,t));(seam/'curl').write_text('#!/bin/sh\nexec '+shutil.which('curl')+' --noproxy 127.0.0.1,127.0.0.1 --connect-to 127.0.0.1:9007:127.0.0.1:'+str(s.server_port)+' "$@"\n');(seam/'curl').chmod(0o700)
def bootstrap(payload,name,install=False):
 serve(payload);script=home/'bootstrap.sh';subprocess.run([str(seam/'curl'),'--fail','--silent','-o',str(script),origin+'/bootstrap.sh'],env=env,check=True);assert script.read_bytes()==(payload/'bootstrap.sh').read_bytes();t=Terminal(['bash',script],env,columns=110);t.expect('Would you like to '+('install' if install else 'update')+' the Augment? (Y/n)');t.send('\n')
 if install:t.expect('Up/Down move · Space selects · Enter confirms',120);t.send(b'\x03');output=t.finish(1)
 else:t.expect('The Augment is now updated.',600);output=t.finish()
 (work/(name+'.log')).write_text(output);checks.append(name+' exact downloaded bootstrap / sized PTY / restored terminal')
try:
 bootstrap(old,'baseline-install',True);root=home/'.augment';assert (home/'.local/bin/augment').exists();baseline=json.loads((root/'app/build-info.json').read_text())['build']
 # Existing owner files, supporting revisions and explicit independent choices.
 custom=root/('skills/custom/old-procedure' if baseline>=18 else 'skills/old-procedure');(custom/'references').mkdir(parents=True);(custom/'revisions').mkdir();body='---\nname: old-procedure\ndescription: Owner learned procedure\n---\n\nPreserve the whole package.\n';(custom/'SKILL.md').write_text(body);(custom/'references/detail.md').write_text('owner detail');(custom/'revisions/old.md').write_text('old revision')
 config=root/'config/augment.toml';existing=config.read_text();config.write_text(existing.replace('foreground = true','foreground = false')+'\n# OWNER UPDATE COMMENT\n'+('' if '[skill_learning]' in existing else '[skill_learning]\nforeground=false\nbackground=true\n'))
 before={str(p.relative_to(custom)):p.read_bytes() for p in custom.rglob('*') if p.is_file()};soul=(root/'identity/soul.md').read_bytes()
 # Synthetic current-schema pending evidence in the genuine old installation: updater must preserve it byte-for-byte.
 mods=root/'config/mods.toml';mods.write_text(mods.read_text()+'\nedit-file=true\n')
 seed="import {Tools} from './app/tools.ts';import {Skills} from './app/skills.ts';import {captureReview} from "+json.dumps((repo/'code/app/skill-learning.ts').as_uri())+";const t=new Tools({skills:new Skills('./skills',''),cwd:'./workspace'});t.sessionId='update-origin';captureReview(t,[{role:'user',content:'Pending owner correction: preserve config folders.',memoryId:'update-pending'}]);"
 subprocess.run([str(node),'--input-type=module','-e',seed],cwd=root,env=env,check=True)
 pending=root/'memory/skill-learning.db';pending_before=pending.read_bytes()
 legacy=root/'private/skill-learning/changes.db';legacy.parent.mkdir(parents=True,exist_ok=True);pending.rename(legacy)
 bootstrap(new,'new-feature-update');assert pending.read_bytes()==pending_before and not legacy.exists();target=root/'skills/custom/old-procedure';assert custom==target or not custom.exists();assert {str(p.relative_to(target)):p.read_bytes() for p in target.rglob('*') if p.is_file()}==before;checks.append('actual native update preserves whole owner package/references/revisions')
 values=tomllib.loads(config.read_text());assert values['skill_learning']=={'foreground':False,'background':True};assert '# OWNER UPDATE COMMENT' in config.read_text();assert '# Automatic reusable' in config.read_text();assert 'every 10 model decisions' in config.read_text();assert '15 model/tool-loop' not in config.read_text();assert (root/'identity/soul.md').read_bytes()==soul;checks.append('native update retains mixed false/comments/identity without re-onboarding')
 version=subprocess.run([str(home/'.local/bin/augment'),'--version'],env=env,capture_output=True,text=True,check=True);(work/'installed-version.txt').write_text(version.stdout)
 bootstrap(new,'repeat-update');assert pending.read_bytes()==pending_before;checks.append('native update and repeat preserve durable pending journal byte-for-byte');assert {str(p.relative_to(target)):p.read_bytes() for p in target.rglob('*') if p.is_file()}==before;assert custom==target or not custom.exists();checks.append('repeat update idempotent, no duplicate registration')
 # Run the exact installed normal CLI with the existing offline PTY provider seam.
 subprocess.run([sys.executable,str(repo/'code/development/tests/skill-learning-pty.py'),str(node),str(root),str(work/'installed-pty')],check=True,env=env)
 checks.append('exact native installed runtime passed ordinary chat/review/onboarding/name PTY')
 (work/'result.json').write_text(json.dumps({'offline':True,'checks':checks,'count':len(checks),'root':str(root),'archive':str(new_archive)},indent=2)+'\n');print(json.dumps({'passed':len(checks),'result':str(work/'result.json')}))
finally:
 for server,t in servers:server.shutdown();server.server_close();t.join()
