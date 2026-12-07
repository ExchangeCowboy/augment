import {writeSkill} from "./skill-fixture.ts";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, utimes, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Skills } from "../../app/skills.ts";
export async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "augment-test-"));
  const skills = new Skills(join(root, "skills"), join(root, "revisions"));
  await writeSkill(skills,"fixture-command-runner", "Shell result interpretation.", "Read exit status before reporting success.");
  await mkdir(join(root,"config"),{recursive:true});
  await writeFile(join(root,"config/mods.toml"),'[mods]\nload-skill = true\nrun-command = true\nedit-file = true\nupdate-soul = true\nupdate-user = true\nweb = true\ncortex = true\nremember = true\ndream = true\nonboarding = true\n');
  return { root, skills, cleanup: () => rm(root, { recursive: true, force: true }) };
}
export const print = process.platform === "win32" ? "Write-Output 'augment-test-ok'" : "printf '%s\\n' 'augment-test-ok'";
