import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";

const run=promisify(execFile);
test("release builder retains runtime prompts, excludes only runtime state, and manifests every file",async()=>{
 const root=await mkdtemp(join(tmpdir(),"augment-release-"));
 try {
  const files:Record<string,string>={
   "augment/app/cli.ts":"fixture CLI", "code/app/cli.ts":"fixture CLI",
   "code/package.json":"{}", "augment/app/package.json":'{"scripts":{"start":"node cli.ts"}}', "augment/app/package-lock.json":"{}", "code/package-lock.json":"{}",
   "augment/app/runtime/private.txt":"must not ship", "augment/app/logs/private.txt":"must not ship",
   "augment/app/temp/private.txt":"must not ship", "augment/identity/soul.md":"owner private",
   "code/identity/soul.md":"# Soul\n", "code/config/augment.toml":"first_run = true\n",
   "code/skills/fixture/SKILL.md":"fixture", "code/tools/fixture/tool.json":"{}",
   "augment/tools/fixture/tool.json":"{}"
  };
  for(const name of ["compacted.md","decision-limit.md"]){files[`code/app/prompts/runtime/${name}`]=name;files[`augment/app/prompts/runtime/${name}`]=name;}
  for(const name of ["INSTALLATION.md","augment.cmd","start.ps1","install.cmd","install.ps1","install-command.ps1","install.sh"]){files[`code/${name}`]=name;files[`augment/app/${name}`]=name;}
  for(const name of ["LICENSE","NOTICE","RELEASE_NOTES.md"]){files[name]=name;files[`augment/app/${name}`]=name;}
  for(const [path,text] of Object.entries(files)){await mkdir(join(root,path,".."),{recursive:true});await writeFile(join(root,path),text);}
  const output=join(root,"release");
  await run("python3",[resolve("development/build-release.py"),"--workspace",root,"--output",output]);
  const manifest=JSON.parse(await readFile(join(output,"manifest.json"),"utf8")) as {path:string;sha256:string}[];
  for(const name of ["compacted.md","decision-limit.md"])assert.ok(manifest.some(p=>p.path===`app/prompts/runtime/${name}`));
  assert.ok(!manifest.some(p=>/^app\/(runtime|logs|temp)\//.test(p.path)));
  assert.equal(await readFile(join(output,"augment/identity/soul.md"),"utf8"),"# Soul\n");
  const archive=await run("python3",["-c","import tarfile,sys,json; print(json.dumps([m.name for m in tarfile.open(sys.argv[1]) if m.isfile()]))",join(output,"release.tar.gz")]);
  assert.deepEqual(JSON.parse(archive.stdout).sort(),[...manifest.map(p=>`augment/${p.path}`),"augment/.augment-shipped.json","manifest.json"].sort());
  // A stale generated package is not an acceptable release input.
  await writeFile(join(root,"augment/app/prompts/runtime/compacted.md"),"stale");
  await assert.rejects(run("python3",[resolve("development/build-release.py"),"--workspace",root,"--output",join(root,"stale-release")]));
 }finally{await rm(root,{recursive:true,force:true});}
});
