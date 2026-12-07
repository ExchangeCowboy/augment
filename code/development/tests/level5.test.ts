import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const product=process.env.AUGMENT_ACCESS_PRODUCT??resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const load=(p:string)=>import(pathToFileURL(join(product,p)).href);
const {AccessPolicy,accessBlock}=await load('app/access.ts');
const {runProcess}=await load('app/process.ts');
const {Tools}=await load('app/tools.ts');const {Skills}=await load('app/skills.ts');
const q=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'";
test('Level5 direct full-account shell and shared mutation checks, no bwrap, credential-free children',async()=>{
 const root=await mkdtemp(join(process.env.TMPDIR!,'level5-'));const outside=await mkdtemp(join(process.env.TMPDIR!,'level5-outside-'));
 for(const d of ['identity','config','workspace','skills'])await mkdir(join(root,d));
 for(const f of ['augment.md','souloverride.md'])await writeFile(join(root,'identity',f),'original');
 await writeFile(join(root,'config/augment.toml'),'[access]\nlevel=5\nexclude="identity, config, workspace/excluded"\n');
 await writeFile(join(root,'config/mods.toml'),'[mods]\nrun-command=true\nedit-file=true\n');
 await symlink(outside,join(root,'workspace/alias'));
 const policy=new AccessPolicy(root),work=join(root,'workspace');
 for(const p of ['identity/augment.md','identity/souloverride.md','config/augment.toml','workspace/excluded','workspace/alias/file'])policy.check(join(root,p),true);
 policy.check(join(outside,'file'),true);policy.check(root,true);
 const text=accessBlock('owner',policy);assert.match(text,/without Bubblewrap/);assert.doesNotMatch(text,/always agent-read-only/);
 const original=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='SYNTHETIC_NOT_A_SECRET';
 await writeFile(join(work,'ordinary.py'),"from pathlib import Path\nimport subprocess\nPath('script-output').write_text('script')\nassert subprocess.run(['/bin/sh','-c','echo grandchild > grandchild']).returncode == 0\n");
 const cmd=`set -e; /usr/bin/python3 ordinary.py; echo '# shell-write' >> ${q(join(root,'config/augment.toml'))}; echo changed > ${q(join(root,'identity/augment.md'))}; rm ${q(join(root,'identity/souloverride.md'))}; echo replacement > ${q(join(root,'identity/new'))}; mv ${q(join(root,'identity/new'))} ${q(join(root,'identity/souloverride.md'))}; echo config > ${q(join(root,'config/shell'))}; echo excluded > excluded; echo outside > alias/file; /bin/sh -c 'echo child > child'; test -z "\${OPENAI_API_KEY:-}"; test -z "\${NODE_OPTIONS:-}"; printf PASS`;
 const p=policy.shell(cmd,work);if(original===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=original;
 assert.equal(p.executable,'/bin/sh');assert.deepEqual(Object.keys(p.env).sort(),['HOME','LANG','PATH','TERM','TMPDIR']);
 const result=await runProcess(p.executable,p.args,{cwd:work,env:p.env,timeoutMs:10000});assert.equal(result.exitCode,0,result.stderr);assert.equal(result.stdout,'PASS');
 assert.equal(await readFile(join(root,'identity/augment.md'),'utf8'),'changed\n');assert.equal(await readFile(join(outside,'file'),'utf8'),'outside\n');
 const tools=new Tools({cwd:work,skills:new Skills(join(root,'skills'),join(root,'skills/.revisions'))});
 for(const name of ['apply-patch-use','command-runner-use']){const loaded=await tools.execute('load-skill',{name});assert.equal(loaded.ok,true,loaded.error);}
 for(const file of [join(root,'identity/augment.md'),join(root,'config/editor'),join(outside,'editor')]){
  const r=await tools.execute('edit-file',{patch:`*** Begin Patch\n*** ${file.endsWith('augment.md')?'Update':'Add'} File: ${file}\n${file.endsWith('augment.md')?'@@\n-changed\n+edited':'+edited'}\n*** End Patch`});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(await readFile(file,'utf8'),'edited\n');
 }
 for(const file of ['identity/soul.md','identity/user.md','identity/souloverride.md','memory/manual.md']){
  const path=join(root,file);await mkdir(dirname(path),{recursive:true});await writeFile(path,'before\n');
  const r=await tools.execute('edit-file',{patch:`*** Begin Patch\n*** Update File: ${path}\n@@\n-before\n+after\n*** End Patch`});assert.equal(r.ok,true,JSON.stringify(r));assert.equal(await readFile(path,'utf8'),'after\n');
 }
 const r=await tools.execute('run-command',{command:'printf ordinary > ordinary'});assert.equal(r.ok,true,JSON.stringify(r));
 assert.equal((await tools.execute('/permission 1',{})).ok,false);
});
