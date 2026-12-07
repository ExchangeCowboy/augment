#!/usr/bin/env python3
"""Focused exact bootstrap fresh/old-overlay skill migration, offline only."""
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
        script = '''import assert from 'node:assert/strict';
import {Tools} from './app/tools.ts';import {Skills} from './app/skills.ts';import {ModRegistry} from './app/mods.ts';import {Agent} from './app/agent.ts';import {loadConfig} from './app/config.ts';
const root=process.cwd(),expected=process.argv[1]==='true';const config=await loadConfig(root+'/config/augment.toml');
function create(){return new Tools({skills:new Skills(root+'/skills',root+'/skills/.revisions'),cwd:root,settings:config.tools,firstRun:true});}
let t=create();assert.equal(t.registry.has('load_skill'),false);assert.equal(t.registry.has('save_skill'),false);assert.equal(t.enabled('load-skill'),expected);assert.equal('save' in t.skills,false);
assert.ok((await t.skills.catalog()).some(s=>s.name==='custom-owner'));
if(expected){assert.equal((await t.execute('load-skill',{name:'custom-owner'})).ok,true);assert.doesNotMatch(t.specs().find(s=>s.name==='load-skill').description,/skill-management/);}
await t.mods.setEnabled('skill-management',true);t=create();assert.ok((await t.skills.catalog()).some(s=>s.name==='skill-management'));
if(expected){assert.match(t.specs().find(s=>s.name==='load-skill').description,/skill-management/);assert.equal((await t.execute('load-skill',{name:'skill-management'})).ok,true);}
await t.mods.setChoices(Object.fromEntries(t.mods.statuses().filter(s=>!s.error).map(s=>[s.id,false])));t=create();assert.equal(t.mods.statuses().filter(s=>s.running).length,0);assert.equal(await new Agent({tools:t,personality:'Offline',provider:{next:async()=>({kind:'reply',message:'plain chat'})}}).run('hello'),'plain chat');
console.log(JSON.stringify({reader:expected,legacyAbsent:true,customCatalog:true,managementRestart:true,allOffChat:true}));'''
        result = subprocess.run([str(node), '--input-type=module', '-e', script, str(expected).lower()], cwd=root, env=env(home), text=True, capture_output=True)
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
            for name,text in kept.items():
                target=root/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_text(text)
            serve(payload); assert (payload/'bootstrap.sh').read_bytes() == (subprocess.check_output([str(route/'curl'),'-fsS',info['origin']+'/bootstrap.sh'],env=env(home)))
            bootstrap(home,True)
            for name,text in kept.items():assert (root/name).read_text()==text,name
            for name in ('skills/apply-patch-use/SKILL.md','skills/self-development/SKILL.md'):
                assert 'save_skill' not in (root/name).read_text(),name
            for tool in ('load_skill','save_skill'):
                for filename in ('tool.json',tool+'.ts'):assert not (root/'tools'/tool/filename).exists()
            evidence.append(dict(case=home.name,registry=registry(home,enabled),preserved=list(kept)))
        serve(payload);home=work/'fresh';home.mkdir();bootstrap(home)
        root=home/'.augment'
        for tool in ('load_skill','save_skill'):assert not (root/'config'/(tool+'.toml')).exists()
        custom=root/'skills/custom-owner/SKILL.md';custom.parent.mkdir();custom.write_text('---\nname: custom-owner\ndescription: Fresh fixture\n---\n\nInstructions.\n')
        evidence.append(dict(case='fresh',registry=registry(home,True)))
        result=dict(status='passed',checks=evidence,archive=info['archive'],archive_sha256=hashlib.sha256((payload/info['archive']).read_bytes()).hexdigest(),bootstrap_sha256=hashlib.sha256((payload/'bootstrap.sh').read_bytes()).hexdigest(),scope='Exact payload routed locally; real downloaded fresh install and old-overlay update; config cancelled; no services, live model, remote access or publishing.')
        (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:
        harness.close()

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('payload','old-archive','node','work'):p.add_argument('--'+name,type=Path,required=True)
    a=p.parse_args();exercise(a.payload.resolve(),a.old_archive.resolve(),a.node.resolve(),a.work.resolve())
