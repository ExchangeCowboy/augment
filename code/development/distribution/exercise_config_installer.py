#!/usr/bin/env python3
"""Exact pinned installer/config/daemon lifecycle; injected manager only, offline provider."""
import argparse, hashlib, importlib.util, json, os, shlex, shutil, subprocess, tarfile, threading, time, tomllib, re, urllib.request, http.cookiejar
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal, ModelFixture, select_custom, custom_finish

def main(payload,work,selection="all"):
    work.mkdir(parents=True,exist_ok=False)
    info=json.loads((payload/'payload.json').read_text());archive=payload/info['archive']
    assert hashlib.sha256(archive.read_bytes()).hexdigest()==info['sha256']
    spec=importlib.util.spec_from_file_location('pinned_server',payload/'serve.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    server=ThreadingHTTPServer(('127.0.0.1',0),module.Handler);server.root=payload
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start();fixture=ModelFixture()
    origin=urlsplit(info['origin']);real_curl=shutil.which('curl');analyze=shutil.which('systemd-analyze');seam=work/'route';seam.mkdir()
    route=f'{origin.hostname}:{origin.port}:127.0.0.1:{server.server_port}'
    curl=seam/'curl';curl.write_text('#!/bin/sh\nexec '+shlex.quote(real_curl)+' --noproxy '+shlex.quote(origin.hostname+',127.0.0.1')+' --connect-to '+shlex.quote(route)+' "$@"\n');curl.chmod(0o700)
    for name in ['systemctl','loginctl','systemd-analyze']:
        path=seam/name;shutil.copy2(Path(__file__).with_name('injected_manager.py'),path);path.chmod(0o700)
    results=[];logs=[];daemon=None;private_node_download=False
    try:
        for cancel in ([False,True] if selection in ("all","config") else [False]):
            fixture.requests.clear();fixture.auth.clear();fixture.posts=0
            home=work/('cancel-retry-home' if cancel else 'success-home');home.mkdir();(home/'.bashrc').write_text('# owner retained\n')
            env={**os.environ,'HOME':str(home),'XDG_CONFIG_HOME':str(home/'.config'),'PATH':str(seam)+':'+os.environ['PATH'],'TERM':'xterm-256color','AUGMENT_TEST_MANAGER_HOME':str(home),'AUGMENT_TEST_REAL_ANALYZE':analyze}
            env.pop('AUGMENT_DATA_DIR',None);env.pop('AUGMENT_CODEX_BIN',None);env.pop('AUGMENT_BACKGROUND_TASK_ID',None)
            script=home/'bootstrap.sh'
            subprocess.run([str(curl),'--fail','--silent','--show-error','-o',str(script),info['origin']+'/bootstrap.sh'],env=env,check=True,timeout=30)
            assert script.read_bytes()==(payload/'bootstrap.sh').read_bytes()
            t=Terminal(['bash','-c','bash "$1"; code=$?; printf "\\nSHELL_RETURN:%s\\n" "$code"; exit "$code"','installer-shell',script],env)
            t.expect('Would you like to install the Augment? (Y/n)');t.send('\n')
            t.expect('Our first step is to configure the Augment to use an LLM.',600)
            destination=home/'.augment';launcher=home/'.local/bin/augment';unit=home/'.config/systemd/user/augment.service'
            assert (destination/'config/installer-complete').is_file() and launcher.is_file()
            private_node_download=private_node_download or (destination/'app/node-runtime/bin/node').is_file()
            initial_mod_choices=tomllib.loads((destination/'config/mods.toml').read_text())['mods']
            if cancel:
                t.send(b'\x03');t.expect('SHELL_RETURN:1');output=t.finish(1)
                assert 'harness remains installed' in output and destination.is_dir()
                assert tomllib.loads((destination/'config/augment.toml').read_text()).get('provider',{})=={}
                guard=subprocess.run([str(launcher)],env=env,text=True,capture_output=True,timeout=30)
                assert guard.returncode==0 and 'No model provider configured.' in guard.stdout
                logs.append({'case':'installer-config-cancel','output':output})
                t=Terminal([launcher,'config'],env);select_custom(t);custom_finish(t,fixture,'n');output=t.finish()
                assert not unit.exists() and not (home/'manager-calls.jsonl').exists()
                results.append('downloaded installer cancel retains completed harness; guarded terminal; installed config retry service No returns without service/manager access')
            else:
                t.offset=t.output.rfind(b'Our first step is to configure the Augment to use an LLM.')
                select_custom(t);custom_finish(t,fixture,'')
                t.expect('Augment service configured.');t.expect('SHELL_RETURN:0');output=t.finish()
                assert unit.is_file() and 'cli.ts" daemon' in unit.read_text() and ' webui' not in unit.read_text()
                owned=json.loads((destination/'.augment-installation.json').read_text())
                assert owned['services']==[{'path':str(unit),'sha256':hashlib.sha256(unit.read_bytes()).hexdigest()}]
                state=json.loads((home/'manager-state.json').read_text());assert state['active'] and state['enabled']
                results.append('exact downloaded bootstrap auto-config default service Yes: native daemon unit parser, enabled/active readback and ownership (manager injected) then shell, no auto-chat')
            assert fixture.key not in output and len(fixture.requests)==0
            logs.append({'case':'config-retry' if cancel else 'installer-success','output':output})
            config=tomllib.loads((destination/'config/augment.toml').read_text());assert config['provider']['model']==fixture.models[1]
            with tarfile.open(archive) as tar:manifest=json.load(tar.extractfile('manifest.json'))
            checked=0
            for item in manifest:
                if item['path']=='config/augment.toml':continue
                if item['path']=='config/mods.toml':
                    with tarfile.open(archive) as source_tar: stock=tomllib.loads(source_tar.extractfile('augment/config/mods.toml').read().decode())['mods']
                    saved=tomllib.loads((destination/item['path']).read_text())['mods']
                    assert all(saved[k]==v for k,v in stock.items())
                    assert all(saved[k]==v for k,v in initial_mod_choices.items()),'existing mod choices changed'
                    assert all(v==(k=='load-skill') for k,v in saved.items() if k not in initial_mod_choices),'newly discovered mods must be inert except the default-on bootstrap reader'
                    continue
                assert hashlib.sha256((destination/item['path']).read_bytes()).hexdigest()==item['sha256'],item['path'];checked+=1
            def invoke(args):
                p=subprocess.run([str(launcher),*args],env=env,text=True,capture_output=True,timeout=30)
                assert p.returncode==0,p.stdout+p.stderr
                return p.stdout
            def status(args=['daemon','status']):return json.loads(invoke(args))
            def wait_ready():
                deadline=time.monotonic()+15
                while time.monotonic()<deadline:
                    p=subprocess.run([str(launcher),'daemon','status'],env=env,text=True,capture_output=True,timeout=10)
                    if p.returncode==0:
                        value=json.loads(p.stdout)
                        if value['webui'] is True:return value
                    if daemon.poll() is not None:raise AssertionError('Daemon exited: '+daemon_log.read_text())
                    time.sleep(.1)
                raise AssertionError('Daemon not ready')
            if not cancel and selection in ("all","daemon"):
                (destination/'config/webui.toml').write_text('bind="127.0.0.1"\nrequire_password=true\n')
                # Actual final archive ExecStart process: no manager involved in this foreground/process acceptance.
                daemon_log=home/'daemon.log';handle=daemon_log.open('w')
                daemon=subprocess.Popen([str(launcher),'daemon'],env=env,stdin=subprocess.DEVNULL,stdout=handle,stderr=handle)
                first=wait_ready();assert first['webui'] is True and first['tasks']==[]
                time.sleep(.4);assert len(fixture.requests)==0
                assert Path(f'/proc/{daemon.pid}/task/{daemon.pid}/children').read_text().strip()==''
                assert list((destination/'memory/history').glob('*.json'))==[]
                match=re.search(r'WebUI: (http://\S+)',daemon_log.read_text());assert match,daemon_log.read_text()
                web_url=match.group(1)
                browser=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                def web(path,value=None):
                    request=urllib.request.Request(web_url+path,data=None if value is None else json.dumps(value).encode(),headers={'Origin':web_url,'Content-Type':'application/json'})
                    with browser.open(request,timeout=10) as response:return json.load(response)
                web('/api/login',{'password':(destination/'config/webui-auth/initial-password').read_text().strip()})
                conversation=web('/api/sessions',{'title':'Installed service continuity fixture'})['id']
                web('/api/sessions/'+conversation+'/draft',{'revision':0,'text':'Unsent installed service draft'})
                assert web('/api/sessions/'+conversation+'/draft')['text']=='Unsent installed service draft'
            if not cancel and selection in ("all","native"):
                # Resolve the native optional dependency from the extracted installed
                # app, not source node_modules or an inherited NODE_PATH.
                native_env=dict(env);native_env.pop('NODE_PATH',None)
                node=shlex.split(launcher.read_text().split('exec ',1)[1])[0]
                probe="import {createRequire} from 'node:module';const sharp=createRequire("+json.dumps(str(destination/'app/package.json'))+")('sharp');const b=await sharp({create:{width:2,height:3,channels:3,background:{r:17,g:33,b:91}}}).png().toBuffer();const {data,info}=await sharp(b).raw().toBuffer({resolveWithObject:true});if(info.width!==2||info.height!==3||data[0]!==17||data[1]!==33||data[2]!==91)throw Error('native pixels mismatch');console.log(sharp.versions.sharp);"
                checked_native=subprocess.run([node,'--input-type=module','-e',probe],cwd=home,env=native_env,text=True,capture_output=True,timeout=20)
                assert checked_native.returncode==0 and checked_native.stdout.strip()=='0.35.6',checked_native.stderr
                results.append('actual installed app resolves sharp 0.35.6 native optional dependency and decodes exact fixture pixels outside source')
            if not cancel and selection in ("all","daemon"):
                duplicate=subprocess.run([str(launcher),'daemon'],env=env,text=True,capture_output=True,timeout=15)
                assert duplicate.returncode==1 and 'already running or locked' in duplicate.stderr
                task=status(['daemon','submit','offline fixture background model tool work'])
                deadline=time.monotonic()+30
                while time.monotonic()<deadline:
                    result=status(['daemon','task',task['id']])
                    if result['state'] in ['complete','failed']:break
                    time.sleep(.1)
                assert result['state']=='complete' and 'Offline config fixture tool turn complete.' in result['output'],result
                assert len(fixture.requests)==3 and all(x['model']==fixture.models[1] for x in fixture.requests)
                import sqlite3
                with sqlite3.connect('file:'+str(destination/'memory/mainmemory.db')+'?mode=ro',uri=True) as db:
                    entries=[{'role':row[0],'content':row[1]} for row in db.execute('SELECT role,content FROM messages')]
                assert any(json.loads(e['content']).get('name')=='remember' and json.loads(e['content']).get('ok') is True for e in entries if e.get('role')=='tool')
                results.append('actual final installed normal daemon includes authenticated WebUI/draft with no idle provider call; duplicate refused; explicit task drives saved model and native remember tool/reply')
                count=len(fixture.requests);time.sleep(.3);assert len(fixture.requests)==count
                # Terminal harness still usable while the service process is idle.
                fixture.posts=0
                assert 'Offline config fixture tool turn complete.' in invoke(['chat','--prompt','offline terminal model tool turn while daemon remains available'])
                assert daemon.poll() is None and status()['active'] is False
                results.append('terminal augment model/tool turn coexists with idle daemon; status/task reads never infer')
                daemon.terminate();assert daemon.wait(timeout=10)==0;handle.close();daemon=None
                handle=daemon_log.open('a');daemon=subprocess.Popen([str(launcher),'daemon'],env=env,stdin=subprocess.DEVNULL,stdout=handle,stderr=handle)
                count=len(fixture.requests);wait_ready();assert status(['daemon','task',task['id']])['state']=='complete';assert web('/api/sessions/'+conversation+'/draft')['text']=='Unsent installed service draft';time.sleep(.3);assert len(fixture.requests)==count
                daemon.terminate();assert daemon.wait(timeout=10)==0;handle.close();daemon=None
                results.append('actual final daemon SIGTERM clean exit/restart, durable task completion and authenticated WebUI cookie/draft continuity, no automatic replay/inference')
                assert 'Restarted augment.service (active, new invocation).' in invoke(['restart'])
                results.append('final installed augment restart verifies owned active unit new invocation through injected manager')
            before_calls=(home/'manager-calls.jsonl').read_text() if (home/'manager-calls.jsonl').exists() else ''
            p=subprocess.run([str(launcher),'uninstall'],input='yes\n',env=env,text=True,capture_output=True,timeout=30)
            assert p.returncode==0 and not destination.exists() and not launcher.exists() and not unit.exists(),p.stdout+p.stderr
            assert (home/'.bashrc').read_text()=='# owner retained\n'
            if not cancel:
                calls=[json.loads(line) for line in (home/'manager-calls.jsonl').read_text().splitlines()]
                assert any('disable' in call and '--now' in call for call in calls)
                assert not json.loads((home/'manager-state.json').read_text())['loaded']
            else:assert before_calls==''
            assert list((home/'.cache/augment-bootstrap').iterdir())==[]
            results.append(('no-service cancel/retry' if cancel else 'owned-service')+' final installed uninstall preserves owner shell settings; exact unit removal verified with injected manager')
        summary={'status':'passed','selection':selection,'checks':results,'archive':info['archive'],'archive_sha256':info['sha256'],'bootstrap_sha256':hashlib.sha256((payload/'bootstrap.sh').read_bytes()).hexdigest(),'manifest_files_verified_per_install':checked,'private_node_download':private_node_download,'count':len(results),'scope':'Exact pinned bytes routed to loopback; isolated HOME and injected manager. Only selected '+selection+' boundaries executed; no remote deployment or owner credentials/inference.'}
        (work/'logs.json').write_text(json.dumps(logs,indent=2)+'\n');(work/'result.json').write_text(json.dumps(summary,indent=2)+'\n');print(json.dumps(summary))
    finally:
        if daemon and daemon.poll() is None:daemon.terminate();daemon.wait(timeout=10)
        fixture.close();server.shutdown();server.server_close();thread.join()

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--payload',type=Path,required=True);p.add_argument('--work',type=Path,required=True);p.add_argument('--selection',choices=('all','config','daemon','native'),default='all');a=p.parse_args();main(a.payload.resolve(),a.work.resolve(),a.selection)
