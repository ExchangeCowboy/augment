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
  await run("python3",[resolve("development/tests/package_fixture.py"),root]);
  // This test's private-state injections are not part of the shared stock skeleton.
  for(const path of ["augment/app/runtime/private.txt","augment/app/logs/private.txt","augment/app/temp/private.txt","augment/identity/soul.md"]){await mkdir(join(root,path,".."),{recursive:true});await writeFile(join(root,path),"must not ship owner bytes");}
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
