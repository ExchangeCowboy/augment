import assert from "node:assert/strict";
import { test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { dataDirectory, initializeData } from "../../app/paths.ts";

test("single-root layouts ignore old sibling-data pointers, with explicit overrides", async () => {
  const root = await mkdtemp(join(tmpdir(), "augment-layout-"));
  const inherited=process.env.AUGMENT_DATA_DIR;
  delete process.env.AUGMENT_DATA_DIR;
  try {
    assert.equal(await dataDirectory(root, undefined), root);
    await writeFile(join(root, "installation.toml"), 'data_directory = "../personal"\n');
    assert.equal(await dataDirectory(root, undefined), root);
    assert.equal(await dataDirectory(root, join(root, "practice")), join(root, "practice"));
    await writeFile(join(root, "installation.toml"), 'data_directory = 42\n');
    assert.equal(await dataDirectory(root, undefined), root);
    await assert.rejects(dataDirectory(root, ""), /must not be empty/);
  } finally { if(inherited===undefined)delete process.env.AUGMENT_DATA_DIR;else process.env.AUGMENT_DATA_DIR=inherited; await rm(root, { recursive: true, force: true }); }
});

test("initialization and later upgrades preserve personal settings and learned skills", async () => {
  const root = await mkdtemp(join(tmpdir(), "augment-belongings-"));
  try {
    await cp("config", join(root, "config"), { recursive: true });
    await cp("skills", join(root, "skills"), { recursive: true });
    const data = join(root, "personal");
    await initializeData(root, data);
    const settings = join(data, "config", "augment.toml");
    await mkdir(join(data,"skills/custom/owner-routine"),{recursive:true});
    const skill = join(data, "skills/custom/owner-routine/SKILL.md");
    await writeFile(settings, "# Personal settings\n");
    await writeFile(skill, "My learned routine\n");
    await writeFile(join(root, "config", "augment.toml"), "# New defaults\n");
    await initializeData(root, data);
    assert.ok((await readFile(settings, "utf8")).startsWith("# Personal settings\n"));
    assert.match(await readFile(settings,"utf8"),/# Automatic reusable skill learning/);
    assert.equal(await readFile(skill, "utf8"), "My learned routine\n");
  } finally { await rm(root, { recursive: true, force: true }); }
});
