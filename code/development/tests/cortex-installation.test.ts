import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, cp, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { preserveInstallation } from '../../app/installation-state.ts';
import { ModRegistry } from '../../app/mods.ts';
import { ToolRegistry } from '../../app/tool-registry.ts';

const product=resolve(import.meta.dirname,'../..');
const obsolete=['tool.json','cortex.ts','store.ts'];
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'augment-cortex-upgrade-'));
 const installed=join(root,'installed'),stage=join(root,'stage');
 for(const dir of ['identity','config','data/cortex','tools/cortex','tools/custom'])await mkdir(join(installed,dir),{recursive:true});
 for(const file of obsolete)await writeFile(join(installed,'tools/cortex',file),file==='tool.json'?JSON.stringify({name:'cortex',description:'Legacy Cortex',parameters:{type:'object'},entry:'cortex.ts',defaults:{enabled:true,automatic:false}}):'export async function execute(){return {ok:true};}\n');
 const kept:Record<string,string>={
  'identity/soul.md':'# Owner soul\n',
  'data/cortex/Owner.md':'# Owner evidence\nDo not replace.\n',
  'tools/cortex/owner-notes.txt':'custom contents beside obsolete shipped code\n',
  'tools/custom/custom.ts':'export async function execute(){return {ok:true};}\n',
  'tools/custom/tool.json':JSON.stringify({name:'custom',description:'Owner tool',parameters:{type:'object'},entry:'custom.ts',defaults:{enabled:true}}),
  'config/cortex.toml':'# owner config\nenabled = true\nautomatic = false\n',
  'config/mods.toml':'# explicit owner choices\n[mods]\ncortex = true\n',
 };
 for(const [name,bytes]of Object.entries(kept))await writeFile(join(installed,name),bytes);
 await mkdir(join(stage,'mods'),{recursive:true});await mkdir(join(stage,'tools'));
 await cp(join(product,'mods/cortex'),join(stage,'mods/cortex'),{recursive:true});
 return {root,installed,stage,kept};
}
async function verify(target:string,kept:Record<string,string>,modEnabled=true,toolEnabled=true){
 // Construct the actual combined registry first: the regression throws a duplicate collision here.
 const mods=new ModRegistry(join(target,'mods'),join(target,'config'));
 const tools=new ToolRegistry([join(target,'tools'),...mods.toolRoots()],join(target,'config'));
 assert.equal(tools.names().includes('cortex'),modEnabled);
 assert.equal(tools.names().filter(name=>name.startsWith('cortex-')).length,0);
 assert.equal(tools.specs().filter(spec=>spec.name==='cortex'&&tools.enabled(spec.name)).length,modEnabled&&toolEnabled?1:0);
 assert.equal(tools.names().includes('custom'),true);
 for(const file of obsolete)assert.equal(existsSync(join(target,'tools/cortex',file)),false,file);
 for(const [name,bytes]of Object.entries(kept))assert.equal(await readFile(join(target,name),'utf8'),bytes,name);
}

for(const [modEnabled,toolEnabled]of [[true,true],[true,false],[false,true]])test(`local preservation retires only shipped Cortex paths (mod: ${modEnabled}, tool: ${toolEnabled})`,async()=>{
 const f=await fixture();try{
  f.kept['config/mods.toml']=`# explicit owner choices\n[mods]\ncortex = ${modEnabled}\n`;
  f.kept['config/cortex.toml']=`# owner config\nenabled = ${toolEnabled}\nautomatic = false\n`;
  for(const name of ['config/mods.toml','config/cortex.toml'])await writeFile(join(f.installed,name),f.kept[name]);
  await preserveInstallation(f.installed,f.stage);
  await verify(f.stage,f.kept,modEnabled,toolEnabled);
  await preserveInstallation(f.installed,f.stage);
  await verify(f.stage,f.kept,modEnabled,toolEnabled);
  for(const file of obsolete)assert.equal(existsSync(join(f.installed,'tools/cortex',file)),true,'original installation remains intact');
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test('preservation without the Cortex mod keeps the legacy tool intact',async()=>{
 const f=await fixture();try{
  await rm(join(f.stage,'mods/cortex'),{recursive:true});
  await preserveInstallation(f.installed,f.stage);
  const tools=new ToolRegistry(join(f.stage,'tools'),join(f.stage,'config'));
  assert.equal(tools.names().filter(name=>name==='cortex').length,1);
  for(const file of obsolete)assert.equal(existsSync(join(f.stage,'tools/cortex',file)),true);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

test('recombination retires focused interfaces but retains edited guide and custom neighbors',async()=>{
 const f=await fixture();try{
  const folder='mods/cortex';
  await mkdir(join(f.installed,folder,'tools/cortex-read'),{recursive:true});await mkdir(join(f.installed,folder,'skills/cortex-read-use'),{recursive:true});
  await writeFile(join(f.installed,folder,'tools/cortex-read/tool.json'),'{"name":"cortex"}');
  await writeFile(join(f.installed,folder,'tools/cortex-read/owner.txt'),'owner tool notes');
  await writeFile(join(f.installed,folder,'skills/cortex-read-use/SKILL.md'),'owner customized combined guide');
  await preserveInstallation(f.installed,f.stage);
  assert.equal(existsSync(join(f.stage,folder,'tools/cortex-read/tool.json')),false);
  assert.equal(existsSync(join(f.stage,folder,'skills/cortex-read-use/SKILL.md')),false);
  assert.equal(await readFile(join(f.stage,folder,'skills/cortex-read-use/SKILL.pre-mod.md'),'utf8'),'owner customized combined guide');
  assert.equal(await readFile(join(f.stage,folder,'tools/cortex-read/owner.txt'),'utf8'),'owner tool notes');
  await verify(f.stage,f.kept);
  await preserveInstallation(f.installed,f.stage);await verify(f.stage,f.kept);
 }finally{await rm(f.root,{recursive:true,force:true});}
});

for(const inventory of [false,true])test(`native Linux staged update retires shipped Cortex paths (old inventory: ${inventory})`,async()=>{
 const f=await fixture();try{
  await mkdir(join(f.stage,'app'),{recursive:true});
  await cp(join(product,'app/remaining-mods-migration.json'),join(f.stage,'app/remaining-mods-migration.json'));
  await mkdir(join(f.installed,'mods/cortex/tools/cortex-read'),{recursive:true});
  await writeFile(join(f.installed,'mods/cortex/tools/cortex-read/tool.json'),'{"name":"cortex"}');
  await mkdir(join(f.installed,'mods/cortex/skills/cortex-read-use'),{recursive:true});
  await writeFile(join(f.installed,'mods/cortex/skills/cortex-read-use/SKILL.md'),'owner customized combined guide');
  const result=spawnSync('python3',['-B','-c',`
import hashlib, importlib.util, json, pathlib, sys
spec = importlib.util.spec_from_file_location('updater', sys.argv[1])
u = importlib.util.module_from_spec(spec); spec.loader.exec_module(u)
root, incoming = map(pathlib.Path, sys.argv[2:4])
(root.parent / '.cache/augment-bootstrap').mkdir(parents=True)
(root / 'app').mkdir()
if sys.argv[4] == 'true':
    (root / u.SHIPPED).write_text(json.dumps([{'path': 'tools/cortex/' + n} for n in ('tool.json', 'cortex.ts', 'store.ts')]))
entries = [{'path': str(p.relative_to(incoming)), 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in incoming.rglob('*') if p.is_file()]
(incoming / u.SHIPPED).write_text(json.dumps(entries))
# Guarded fixture seams: never inspect owner processes, invoke installers/services or launch a runtime.
u.ownership = lambda path: {'launcher': str(root / 'fixture-launcher'), 'services': []}
u.quiescent = lambda *args: None
def prepared(argv, **kwargs):
    assert argv[0] in ('bash', str(root / 'fixture-launcher')) or (argv[0] == u.shutil.which('node') and argv[1:3] == ['--input-type=module', '-e']), argv
u.subprocess.run = prepared
# Migration-only fixture: lifecycle behavior is exercised by test_update_processes.py.
u.Lifecycle=lambda *args:__import__('types').SimpleNamespace(stop=lambda:None,restore=lambda:None,overrides=[])
u.update(root, incoming)
`,join(product,'app/update.py'),f.installed,f.stage,String(inventory)],{encoding:'utf8'});
  assert.equal(result.status,0,result.stdout+result.stderr);
  await verify(f.installed,f.kept);
  assert.equal(existsSync(join(f.installed,'mods/cortex/tools/cortex-read/tool.json')),false);
  assert.equal(existsSync(join(f.installed,'mods/cortex/skills/cortex-read-use/SKILL.md')),false);
  assert.equal(await readFile(join(f.installed,'mods/cortex/skills/cortex-read-use/SKILL.pre-mod.md'),'utf8'),'owner customized combined guide');
 }finally{await rm(f.root,{recursive:true,force:true});}
});
