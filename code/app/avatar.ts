import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { access, copyFile, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import { dataDirectory, initializeData } from "./paths.ts";

export async function launchAvatar(root: string, demo = false): Promise<void> {
  const data = await dataDirectory(root);
  await initializeData(root, data);
  await mkdir(join(data, "config"), { recursive: true });
  try { await copyFile(join(root, "config/avatar.toml"), join(data, "config/avatar.toml"), constants.COPYFILE_EXCL); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const python = join(data, "app/runtime/avatar/Scripts/python.exe");
  if (!demo) {
    try { await access(python); }
    catch { throw new Error(`Local speech needs setup. Run PowerShell -File "${join(root, "app/avatar/setup.ps1")}" -DataDirectory "${data}"`); }
  }
  const require = createRequire(import.meta.url);
  const electron: string = require("electron");
  const env = { ...process.env, AUGMENT_NODE: process.execPath, AUGMENT_DATA_DIR: data, AUGMENT_AVATAR_DEMO: demo ? "1" : "0" };
  delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(electron, [join(root, "app/avatar/main.cjs")], { env, windowsHide: true, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(`Avatar exited (${code}).`)));
  });
}
