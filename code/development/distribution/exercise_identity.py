#!/usr/bin/env python3
"""Focused stateless identity validation against an explicitly selected extracted product."""
import argparse,json,subprocess
from pathlib import Path

def exercise(product,node,work):
    work.mkdir(parents=True,exist_ok=False)
    script="import assert from 'node:assert/strict';import {validateSoul} from "+json.dumps((product/'app/soul.ts').as_uri())+";assert.equal(validateSoul('🧭'.repeat(20000)),20000);assert.throws(()=>validateSoul('  \\n '),/nonempty/);console.log(JSON.stringify({longUnicodeCharacters:20000,emptyRejected:true}));"
    result=subprocess.run([str(node),'--input-type=module','-e',script],text=True,capture_output=True,timeout=20)
    (work/'result.json').write_text(json.dumps({'exit':result.returncode,'stdout':result.stdout,'stderr':result.stderr},indent=2)+'\n')
    assert result.returncode==0,result.stdout+result.stderr
    print(result.stdout.strip())
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('product','node','work'):p.add_argument('--'+name,type=Path,required=True)
    a=p.parse_args();exercise(a.product.resolve(),a.node.resolve(),a.work.resolve())
