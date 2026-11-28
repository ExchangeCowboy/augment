#!/usr/bin/env python3
"""Exact local-only downloaded fresh/update + extracted native prerequisite acceptance."""
import argparse, hashlib, importlib.util, json, os, pathlib, shlex, shutil, subprocess, tarfile, threading
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal

def main(payload,old_payload,node,work):
    work.mkdir(parents=True,exist_ok=False); route=work/'route';route.mkdir()
    curl=shutil.which('curl'); assert curl; checks=[]; servers=[]
    def serve(directory,home):
        info=json.loads((directory/'payload.json').read_text())
        assert hashlib.sha256((directory/info['archive']).read_bytes()).hexdigest()==info['sha256']
        spec=importlib.util.spec_from_file_location('fixture_server',directory/'serve.py'); assert spec and spec.loader
        m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
        server=ThreadingHTTPServer(('127.0.0.1',0),m.Handler);setattr(server,'root',directory)
        t=threading.Thread(target=server.serve_forever,daemon=True);t.start();servers.append((server,t))
        origin=urlsplit(info['origin']); mapping=f'{origin.hostname}:{origin.port}:127.0.0.1:{server.server_port}'
        wrapper=route/'curl';wrapper.write_text('#!/bin/sh\nexec '+shlex.quote(curl)+' --noproxy "*" --connect-to '+shlex.quote(mapping)+' "$@"\n');wrapper.chmod(0o700)
        script=home/'bootstrap.sh';subprocess.run([str(wrapper),'-fsS','-o',str(script),info['origin']+'/bootstrap.sh'],check=True)
        assert script.read_bytes()==(directory/'bootstrap.sh').read_bytes()
        return script
    def env(home):
        e=dict(os.environ,HOME=str(home),PATH=str(route)+':'+str(node.parent)+':'+os.environ['PATH'],XDG_CONFIG_HOME=str(home/'.config'),XDG_RUNTIME_DIR=str(home/'run'),TERM='xterm-256color')
        for k in ('AUGMENT_DATA_DIR','AUGMENT_INSTALL_WORK','AUGMENT_PREPARE_ONLY','AUGMENT_BOOTSTRAP_WORKER','AUGMENT_INSTALL_WORKER'): e.pop(k,None)
        return e
    def run(argv,home,operation,log):
        terminal=Terminal(argv,env(home));terminal.expect('Would you like to '+operation+' the Augment? (Y/n)');terminal.send('\n')
        if operation=='install':terminal.expect('Please make a selection and hit <Enter>.',180);terminal.send(b'\x03')
        else:terminal.expect('The Augment is now updated.',180)
        text=terminal.finish(1 if operation=='install' else 0);(work/log).write_text(text)
        assert text.count('Would you like to ')==1,text
        assert (home/'.augment/.augment-installation.json').is_file()
    def probe(home,label):
        root=home/'.augment'
        p=subprocess.run([str(node),str(pathlib.Path(__file__).with_name('bubblewrap_probe.mjs')),str(root),str(root)],env=env(home),capture_output=True,text=True,timeout=20)
        (work/(label+'-sandbox.json')).write_text(p.stdout+p.stderr);assert p.returncode==0,p.stdout+p.stderr
    try:
        home=work/'existing-home';home.mkdir();(home/'run').mkdir()
        run(['bash',str(serve(old_payload,home))],home,'install','old-install.log')
        root=home/'.augment'; config=root/'config/augment.toml';config.write_bytes(config.read_bytes()+b'\n# owner-preservation-sentinel\n')
        files=['config/augment.toml','identity/soul.md','identity/augment.md','config/mods.toml','workspace/owner-data.txt','config/custom-api.key','memory/owner-history.json']
        for name in files:
            p=root/name
            if not p.exists():p.parent.mkdir(parents=True,exist_ok=True);p.write_text('synthetic owner state '+name+'\n')
        before={name:(root/name).read_bytes() for name in files}
        run(['bash',str(serve(payload,home))],home,'update','update.log')
        assert all((root/name).read_bytes()==data for name,data in before.items())
        probe(home,'updated');checks.append('previous served aa48333de5953982 downloaded install -> final exact downloaded update; one consent, owner config/identity/credentials/history/workspace preserved; actual run-command and namespace/identity/config protections pass')
        home=work/'fresh-home';home.mkdir();(home/'run').mkdir()
        run(['bash',str(serve(payload,home))],home,'install','fresh.log');probe(home,'fresh')
        checks.append('exact final downloaded fresh installer, one consent, config cancellation retains installed harness; actual run-command sandbox succeeds')
        extracted=work/'extracted';extracted.mkdir();info=json.loads((payload/'payload.json').read_text())
        with tarfile.open(payload/info['archive']) as archive:archive.extractall(extracted,filter='data')
        manifest=json.loads((extracted/'manifest.json').read_text())
        assert all(hashlib.sha256((extracted/'augment'/x['path']).read_bytes()).hexdigest()==x['sha256'] for x in manifest)
        home=work/'native-home';home.mkdir();(home/'run').mkdir()
        run(['bash',str(extracted/'augment/app/install.sh')],home,'install','native.log');probe(home,'native')
        checks.append('final archive manifest hashes verified; extracted native installer one sized-PTY execution and actual protected shell command pass')
        result={'status':'PASS','checks':checks,'checkCount':len(checks),'manifestFiles':len(manifest),'realAptMutation':False,'remoteAccess':False,'modelCalls':False}
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
    finally:
        for server,t in servers:server.shutdown();server.server_close();t.join()
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--payload',type=pathlib.Path,required=True);p.add_argument('--old-payload',type=pathlib.Path,required=True);p.add_argument('--node',type=pathlib.Path,required=True);p.add_argument('--work',type=pathlib.Path,required=True);a=p.parse_args();main(a.payload.resolve(),a.old_payload.resolve(),a.node.resolve(),a.work.resolve())
