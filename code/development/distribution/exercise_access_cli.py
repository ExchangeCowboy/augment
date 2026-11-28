#!/usr/bin/env python3
"""Real local CLI owner command plumbing with an in-process offline provider hook."""
import argparse, json, os, subprocess, tomllib
from pathlib import Path
from exercise_config import Terminal

def exercise(product,node,work):
    work.mkdir(parents=True,exist_ok=False);data=work/'data'
    subprocess.run([str(node),'--input-type=module','-e',f'import {{initializeData}} from {json.dumps((product/"app/paths.ts").as_uri())};await initializeData(process.argv[1],process.argv[2]);',str(product),str(data)],check=True)
    (data/'config/augment.toml').write_text('[provider]\ntype="codex"\n[access]\nlevel=3\n[onboarding]\nfirst_run=true\n')
    (data/'config/mods.toml').write_text('[mods]\n'+''.join(tomllib.loads(p.read_text())['Id']+' = false\n' for p in (product/'mods').glob('*/mod.toml')))
    calls=work/'calls.jsonl';hook=work/'provider-hook.mjs'
    module='''import {appendFileSync} from 'node:fs';export function createProvider(){return {ready:async()=>{},close:async()=>{},next:async(input)=>{const user=input.history.findLast(e=>e.role==='user')?.content;const setup=input.instructions.includes('inside owner-invoked bounded harness onboarding');if(input.tools.some(t=>/onboarding/.test(t.name)))throw Error('public onboarding tool leaked');appendFileSync(process.env.PROBE_CALLS,JSON.stringify({user,setup,tools:input.tools.map(t=>t.name)})+'\\n');return {kind:'reply',message:setup?(user==='propose'?'```augment-onboarding\\n'+JSON.stringify({soul:'# Agreed CLI soul\\n',user:'# Agreed CLI user\\n'})+'\\n```':'What should I call you?'):'Normal offline chat.'};}};}'''
    hook.write_text("import {registerHooks} from 'node:module';registerHooks({load(url,c,next){if(url.endsWith('/app/providers/index.ts'))return {format:'module',source:"+json.dumps(module)+",shortCircuit:true};return next(url,c);}});")
    env=dict(os.environ,HOME=str(work),AUGMENT_DATA_DIR=str(data),PROBE_CALLS=str(calls),TERM='dumb',NO_COLOR='1')
    t=Terminal([node,'--import',hook,product/'app/cli.ts','chat'],env)
    def send(text):t.expect('YOU › ');t.send(text)
    t.expect('/help for commands');assert not calls.exists() # no automatic onboarding/provider call
    send('/permission\r');t.expect('Selected: 3.');assert not calls.exists()
    before=(data/'config/augment.toml').read_bytes();send('/permission 99\r');t.expect('Select /permission');assert (data/'config/augment.toml').read_bytes()==before
    send('/permission 1\r');t.expect('Selected: 1.');assert tomllib.loads((data/'config/augment.toml').read_text())['access']['level']==1
    send('/onboarding\r');t.expect('What should I call you?')
    send('propose\r');t.expect('Nothing saved yet.');assert 'Agreed CLI soul' not in (data/'identity/soul.md').read_text()
    send('/onboarding cancel\r');t.expect('Onboarding cancelled.');assert tomllib.loads((data/'config/augment.toml').read_text())['onboarding']['first_run']
    send('/onboarding\r');t.expect('What should I call you?');send('propose\r');t.expect('Nothing saved yet.')
    send('/onboarding confirm\r');t.expect('Onboarding durably complete.');assert not tomllib.loads((data/'config/augment.toml').read_text())['onboarding']['first_run']
    send('/new\r');t.expect('New chat started.');n=len(calls.read_text().splitlines())
    send('hello\r');t.expect('Normal offline chat.');events=[json.loads(x) for x in calls.read_text().splitlines()];assert len(events)==n+1 and not events[-1]['setup']
    send('/exit\r');(work/'terminal.log').write_text(t.finish())
    assert (data/'identity/soul.md').read_text()=='# Agreed CLI soul\n'
    result={'status':'passed','provider':'offline injected adapter; no auth/inference/network','calls':events,'checks':['no automatic onboarding','permission list/invalid/save without provider','explicit entry and proposals','cancel pending','L1 narrow confirmed save without mods','durable completion','new does not restart setup','ordinary chat after setup','terminal restored']}
    (work/'result.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ['product','node','work']:p.add_argument('--'+name,type=Path,required=True)
    a=p.parse_args();exercise(a.product.resolve(),a.node.resolve(),a.work.resolve())
