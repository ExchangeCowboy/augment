import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Run the same contract against source or an exact extracted product, without copying code.
const product = resolve(process.env.AUGMENT_TEST_PRODUCT ?? new URL("../..", import.meta.url).pathname);
const { Tools }: typeof import("../../app/tools.ts") = await import(pathToFileURL(join(product, "app/tools.ts")).href);
const { Skills }: typeof import("../../app/skills.ts") = await import(pathToFileURL(join(product, "app/skills.ts")).href);
const { ModRegistry }: typeof import("../../app/mods.ts") = await import(pathToFileURL(join(product, "app/mods.ts")).href);
const enabled = ["teach-agent", "load-skill", "cortex", "a2a", "edit-file", "update-soul"];
async function fixture(work: (tools: InstanceType<typeof Tools>, root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "teach-skill-reference-"));
  try {
    for (const path of ["config", "identity", "skills", "workspace", "memory"]) await mkdir(join(root, path));
    await writeFile(join(root, "config/augment.toml"), "[access]\nlevel = 3\n");
    const mods = new ModRegistry(join(product, "mods"), join(root, "config"));
    await mods.setChoices(Object.fromEntries(mods.statuses().map(s => [s.id, enabled.includes(s.id)])));
    const tools = new Tools({ skills: new Skills(join(root, "skills"), join(root, "skills/.revisions")), cwd: join(root, "workspace"), mods: new ModRegistry(join(product, "mods"), join(root, "config")) });
    await work(tools, root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
test("old stock profiler refreshes dashed tool names, while owner-edited guides stay byte-exact", () => fixture(async (_tools, root) => {
  const { preserveInstallation } = await import(pathToFileURL(join(product, "app/installation-state.ts")).href);
  const name = "skills/augment-core-profiler/SKILL.md";
  const current = await readFile(join(product, name), "utf8");
  assert.match(current, /Use `update-soul`/);
  assert.doesNotMatch(current, /update_soul/);
  // Immutable c50a8b2 stock blob, independently verified against the shipped migration digest.
  // Never reconstruct historical text from today's guide.
  const old = await readFile(new URL('./fixtures/profiler-c50a8b2.md',import.meta.url),'utf8');
  const stockHash = "550ead24a45bc630417876d36f221da66143f2f439ce145ae19156ca9f77cbdd";
  assert.equal(createHash("sha256").update(old).digest("hex"), stockHash);
  const migration = JSON.parse(await readFile(join(product, "app/skill-migration.json"), "utf8"));
  assert.equal(migration[name], stockHash, "shared native/downloaded update contract covers former stock");
  for (const edited of [false, true]) for(const nextGuide of [current,current+'\nHarmless new stock explanation.\n']) {
    const variant=nextGuide===current?'stock':'prose';
    const installed = join(root, `old-${edited}-${variant}`), stage = join(root, `stage-${edited}-${variant}`);
    for (const dir of [join(installed, "identity"), join(installed, "skills/augment-core-profiler"), join(stage, "skills/augment-core-profiler")]) await mkdir(dir, { recursive: true });
    const original = old + (edited ? "\nOwner's retained guidance.\n" : "");
    await writeFile(join(installed, name), original);
    await writeFile(join(stage, name), nextGuide);
    await preserveInstallation(installed, stage);
    assert.equal(await readFile(join(stage, name), "utf8"), edited ? original : nextGuide);
    assert.equal(await readFile(join(installed, name), "utf8"), original, "original installation untouched");
  }
}));

const permit = { action: "permit", peer: "Teacher", id: "reference-check", paths: ["Lesson.md"], demonstration: "Read Lesson.md and write a harmless task-local result." };

test("advertised teaching prerequisite resolves in the real enabled catalog and passes the current-turn gate", () => fixture(async (tools, root) => {
  const spec = tools.specs().find(s => s.name === "teach-agent")!;
  const prerequisite = /First load ([a-z0-9-]+) this turn \(enforced\)/.exec(spec.description)?.[1];
  assert.equal(prerequisite, "augment-teach");
  const catalog = await tools.skills.catalog();
  assert.ok(catalog.some(s => s.name === prerequisite));
  assert.ok(catalog.some(s => s.name === "apply-patch-use"), "legitimate patch guide keeps its name");
  assert.ok(!catalog.some(s => s.name === "skill-management"), "optional management mod stays off");
  assert.equal((await tools.execute("load-skill", { name: "augment-teach-agent" })).ok, false);
  assert.match((await tools.execute("teach-agent", permit)).error!, /load-skill.*augment-teach/);
  assert.equal((await tools.execute("load-skill", { name: prerequisite })).ok, true);
  const skill = await tools.skills.load(prerequisite!);
  assert.equal(tools.loaded.get(prerequisite!), skill.hash);
  await writeFile(join(root, "config/a2a.toml"), `enabled = true
inbound_enabled = false
backchatter_enabled = false
agent_id = "Recipient"
bind_host = "127.0.0.1"
bind_port = 9945
incoming_policy = "isolated_while_interactive"
max_workers = 1
[peers.Teacher]
agent_id = "Teacher"
url = "http://127.0.0.1:9946/"
protocol_version = "1.0"
credential_env = "AUGMENT_A2A_REFERENCE"
channels = []
`);
  const accepted = await tools.execute("teach-agent", permit);
  assert.equal(accepted.ok, true, accepted.error); // Local permit only: no peer/network/model calls.
  tools.loaded.set(prerequisite!, "stale-hash");
  assert.match((await tools.execute("teach-agent", permit)).error!, /load-skill.*augment-teach/);
  await tools.execute("load-skill", { name: prerequisite });
  tools.beginTurn();
  assert.match((await tools.execute("teach-agent", permit)).error!, /load-skill.*augment-teach/);
}));

test("teaching prerequisite does not bypass disabled reader, dependency or teaching package boundaries", () => fixture(async (tools, root) => {
  assert.equal((await tools.execute("load-skill", { name: "augment-teach" })).ok, true);
  tools.settings["load-skill"] = false;
  assert.match((await tools.execute("teach-agent", permit)).error!, /capability load-skill is disabled/);
  delete tools.settings["load-skill"];
  for (const name of ["cortex", "a2a"]) {
    tools.settings[name] = false;
    assert.match((await tools.execute("teach-agent", permit)).error!, /enabled Cortex and A2A/);
    delete tools.settings[name];
  }
  await tools.mods!.setEnabled("teach-agent", false);
  assert.ok((await tools.skills.catalog()).some(s => s.name === "augment-teach"), "pending disable waits for restart");
  const restarted = new Tools({ skills: new Skills(join(root, "skills"), join(root, "skills/.revisions")), cwd: join(root, "workspace"), mods: new ModRegistry(join(product, "mods"), join(root, "config")) });
  assert.ok(!restarted.specs().some(s => s.name === "teach-agent"));
  assert.ok(!(await restarted.skills.catalog()).some(s => s.name === "augment-teach"));
  assert.equal((await restarted.execute("load-skill", { name: "augment-teach" })).ok, false);
  assert.equal((await restarted.execute("teach-agent", permit)).ok, false);
}));
