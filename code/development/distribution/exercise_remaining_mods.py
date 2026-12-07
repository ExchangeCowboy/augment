#!/usr/bin/env python3
"""Exact downloaded fresh/old-overlay remaining Mods conversion, offline only."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import threading
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit
from exercise_config import Terminal
from prepare import prepare
from migration_harness import MigrationHarness


def exercise(payload, old_archive, node, work):
    work.mkdir(parents=True, exist_ok=False)
    info = json.loads((payload / 'payload.json').read_text())
    old_payload = work / 'old-payload'
    prepare(old_archive, old_payload, info['origin'])
    harness = MigrationHarness(payload,node,work)
    route = harness.route
    evidence = []
    serve, env, bootstrap = harness.serve, harness.env, harness.bootstrap
    def registry(home, expected):
        root = home / '.augment'
        # Verify exact archive bytes before fixture writes and exercise installed registry/SDK.
        probe = Path(__file__).with_name('remaining_mods_probe.mjs')
        result = subprocess.run([str(node), str(probe), str(expected).lower()], cwd=root, env=env(home), text=True, capture_output=True)
        (work/(home.name+'-registry.json')).write_text(json.dumps(dict(code=result.returncode,stdout=result.stdout,stderr=result.stderr),indent=2))
        assert result.returncode == 0, result.stdout+result.stderr
        return json.loads(result.stdout)
    try:
        for enabled in (True, False):
            serve(old_payload)
            home=work/('old-enabled' if enabled else 'old-disabled'); home.mkdir()
            bootstrap(home)
            root=home/'.augment'
            # Exercise old overlay without inventory, where stale executables otherwise resurrect.
            if not enabled:
                (root/'.augment-shipped.json').unlink()
            kept={'config/load_skill.toml':'# owner reader choice\nenabled = '+str(enabled).lower()+'\n',
                  'config/save_skill.toml':'# inert legacy saved settings\nenabled = false\n',
                  'tools/load_skill/notes.md':'owner loader notes\n',
                  'tools/save_skill/notes.md':'owner saver notes\n',
                  'skills/custom-owner/SKILL.md':'---\nname: custom-owner\ndescription: Owner fixture\n---\n\nPreserve these instructions.\n',
                  'identity/owner.txt':'owner identity sentinel\n', 'workspace/owner.txt':'workspace sentinel\n'}
            for old in ('a2a','run_command','apply_patch','teach','update_soul','update_user','complete_onboarding'):
                p=root/'config'/(old+'.toml')
                text=p.read_text() if p.exists() else 'enabled = true\n'
                import re
                text=re.sub(r'^enabled\s*=\s*(true|false)', 'enabled = '+str(enabled).lower(), text, flags=re.M)
                kept['config/'+old+'.toml']='# exact owner choice\n'+text
                kept['tools/'+old+'/notes.md']='owner feature notes\n'
            kept['tools/a2a/peer-harness.md']='Owner custom peer guide; retained inert, never loaded.\n'
            kept['skills/personal-onboarding/SKILL.md']='---\nname: personal-onboarding\ndescription: Owner edited setup\n---\n\nOwner onboarding instructions.\n'
            for name,text in kept.items():
                target=root/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_text(text)
            serve(payload); assert (payload/'bootstrap.sh').read_bytes() == (subprocess.check_output([str(route/'curl'),'-fsS',info['origin']+'/bootstrap.sh'],env=env(home)))
            bootstrap(home,True)
            for name,text in kept.items():
                target=root/(name.replace('SKILL.md','SKILL.pre-mod.md') if name=='skills/personal-onboarding/SKILL.md' else name)
                assert target.read_text()==text,name
            for name in ('skills/apply-patch-use/SKILL.md','skills/command-runner-use/SKILL.md','skills/reading-output/SKILL.md','skills/augment-teach/SKILL.md','skills/personal-onboarding/SKILL.md'):
                assert not (root/name).exists(),name
            evidence.append(dict(case=home.name,registry=registry(home,enabled),preserved=list(kept)))
        serve(payload);home=work/'fresh';home.mkdir();bootstrap(home)
        root=home/'.augment'
        for tool in ('load_skill','save_skill'):assert not (root/'config'/(tool+'.toml')).exists()
        custom=root/'skills/custom-owner/SKILL.md';custom.parent.mkdir();custom.write_text('---\nname: custom-owner\ndescription: Fresh fixture\n---\n\nInstructions.\n')
        evidence.append(dict(case='fresh',registry=registry(home,'fresh')))
        result=dict(status='passed',checks=evidence,archive=info['archive'],archive_sha256=hashlib.sha256((payload/info['archive']).read_bytes()).hexdigest(),bootstrap_sha256=hashlib.sha256((payload/'bootstrap.sh').read_bytes()).hexdigest(),scope='Exact payload routed locally; real downloaded fresh install and old-overlay update; config cancelled; no services, live model, remote access or publishing.')
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:
        harness.close()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('payload','old-archive','node','work'):p.add_argument('--'+name,type=Path,required=True)
    a=p.parse_args();exercise(a.payload.resolve(),a.old_archive.resolve(),a.node.resolve(),a.work.resolve())
