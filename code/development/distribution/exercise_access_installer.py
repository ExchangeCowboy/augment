#!/usr/bin/env python3
"""Exact access payload fresh/update probes; loopback only, no real providers."""
import argparse, hashlib, importlib.util, json, os, shlex, shutil, subprocess, threading, tomllib
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal
from prepare import prepare


def exercise(payload, old_archive, node, work, contract):
    work.mkdir(parents=True, exist_ok=False)
    info=json.loads((payload/'payload.json').read_text())
    old_payload=work/'old-payload';prepare(old_archive,old_payload,info['origin'])
    assert hashlib.sha256(old_archive.read_bytes()).hexdigest()=='cb1d7ba87f3a351aa26ab42fca30474f32437fef1540f2f9cd894eb6f553c5e4', 'Must use genuine previous-served archive'
    servers=[];route=work/'route';route.mkdir();curl=shutil.which('curl');assert curl
    checks=[]
    def serve(directory):
        spec=importlib.util.spec_from_file_location('access_payload_server',directory/'serve.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        server=ThreadingHTTPServer(('127.0.0.1',0),module.Handler);server.root=directory
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start();servers.append((server,thread))
        origin=urlsplit(info['origin']);pin=f'{origin.hostname}:{origin.port}:127.0.0.1:{server.server_port}'
        wrapper=route/'curl';wrapper.write_text('#!/bin/sh\nexec '+shlex.quote(curl)+' --noproxy "*" --connect-to '+shlex.quote(pin)+' "$@"\n');wrapper.chmod(0o700)
    def env(home):
        value=dict(os.environ,HOME=str(home),PATH=str(route)+':'+str(node.parent)+':'+os.environ['PATH'],TERM='xterm-256color')
        for key in ('AUGMENT_DATA_DIR','AUGMENT_PREPARE_ONLY','AUGMENT_INSTALL_WORKER'):value.pop(key,None)
        return value
    def bootstrap(home,update=False):
        script=home/'bootstrap.sh';subprocess.run([str(route/'curl'),'-fsS','-o',str(script),info['origin']+'/bootstrap.sh'],env=env(home),check=True)
        terminal=Terminal(['bash',script],env(home));terminal.expect('Would you like to '+('update' if update else 'install')+' the Augment? (Y/n)');terminal.send('\n')
        if update:terminal.expect('The Augment is now updated.',600)
        else:terminal.expect('Please make a selection and hit <Enter>.',600);terminal.send(b'\x03')
        output=terminal.finish(0 if update else 1);(work/(home.name+('-update' if update else '-fresh')+'.log')).write_text(output)
        return output
    def verify(root,name):
        manifest=json.loads((root/'.augment-shipped.json').read_text())
        for item in manifest:
            if item['policy']=='replace-known-code':assert hashlib.sha256((root/item['path']).read_bytes()).hexdigest()==item['sha256'],item['path']
        p=subprocess.run([str(node),'--test',str(contract)],env=env(root.parent)|{'AUGMENT_ACCESS_PRODUCT':str(root)},capture_output=True,text=True,timeout=120)
        (work/(name+'-contract.tap')).write_text(p.stdout+p.stderr);assert p.returncode==0,p.stdout+p.stderr
        assert not (root/'mods/onboarding/mod.toml').exists()
        for path in ['tools/complete_onboarding/tool.json','mods/onboarding/tools/onboarding-tool/tool.json','skills/personal-onboarding/SKILL.md','mods/onboarding/skills/onboarding-skill/SKILL.md']:assert not (root/path).exists(),path
        checks.append({'case':name,'focused_contract':'passed','manifest_runtime_hashes':'matched'})
    try:
        for completed,inventory in [(True,True),(False,False)]:
            serve(old_payload);home=work/('old-completed' if completed else 'old-incomplete-no-inventory');home.mkdir();bootstrap(home)
            root=home/'.augment'
            if not inventory:(root/'.augment-shipped.json').unlink()
            edited='---\nname: onboarding-skill\ndescription: Owner edited guide\n---\n\nKeep this guide inert.\n'
            kept={'config/augment.toml':'# preserved owner settings\n[provider]\n[onboarding]\nfirst_run = '+str(not completed).lower()+'\n',
                  'config/mods.toml':'[mods]\nonboarding = '+str(not completed).lower()+'\n',
                  'config/onboarding-tool.toml':'# preserve inert settings\nenabled = true\n',
                  'identity/soul.md':'# Synthetic owner soul\n','identity/user.md':'# Synthetic owner user\n',
                  'identity/souloverride.md':'Owner override sentinel\n','identity/augment.md':'Owner instructions sentinel\n',
                  'workspace/owner.md':'Owner workspace sentinel\n',
                  'mods/onboarding/skills/onboarding-skill/SKILL.md':edited,
                  'skills/personal-onboarding/SKILL.md':edited.replace('name: onboarding-skill','name: personal-onboarding')}
            for path,text in kept.items():p=root/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
            # Pre-inventory shipped executable must retire even if package no longer ships.
            p=root/'tools/complete_onboarding/tool.json';p.parent.mkdir(parents=True,exist_ok=True);p.write_text('{}')
            serve(payload);bootstrap(home,True)
            for path,text in kept.items():
                target=root/(path.replace('SKILL.md','SKILL.pre-mod.md') if path.endswith('SKILL.md') else path)
                assert target.read_text()==text,path
            verify(root,home.name)
            bootstrap(home,True)
            assert tomllib.loads((root/'config/augment.toml').read_text())['onboarding']['first_run']==(not completed)
            checks[-1]['repeat_update']='passed';checks[-1]['preserved']=list(kept)
        serve(payload);home=work/'fresh';home.mkdir();bootstrap(home)
        root=home/'.augment';assert tomllib.loads((root/'config/augment.toml').read_text())['access']['level']==3
        verify(root,'fresh')
        result={'status':'passed','checks':checks,'archive':info['archive'],'archive_sha256':hashlib.sha256((payload/info['archive']).read_bytes()).hexdigest(),'bootstrap_sha256':hashlib.sha256((payload/'bootstrap.sh').read_bytes()).hexdigest(),'scope':'Exact pinned local loopback downloads; genuine cb1d7ba87f3a351a update, no model/auth/guest/service/deployment calls.'}
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:
        for server,thread in servers:server.shutdown();server.server_close();thread.join()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ['payload','old-archive','node','work','contract']:parser.add_argument('--'+name,type=Path,required=True)
    a=parser.parse_args();exercise(a.payload.resolve(),a.old_archive.resolve(),a.node.resolve(),a.work.resolve(),a.contract.resolve())
