import { existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

/** Read the official optional packages' platform metadata, not hard-coded triples. */
function bundledCodex(platform: NodeJS.Platform, anchor: string | URL = import.meta.url): string | undefined {
  const require = createRequire(anchor);
  let manifest: { optionalDependencies?: Record<string,string> };
  try { manifest = JSON.parse(readFileSync(require.resolve('@openai/codex/package.json'), 'utf8')); }
  catch { return undefined; }
  for (const name of Object.keys(manifest.optionalDependencies ?? {})) {
    let directory: string, metadata: { os?: string[]; cpu?: string[] };
    try {
      directory = dirname(require.resolve(`${name}/package.json`));
      metadata = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
    } catch { continue; } // Other platforms are deliberately absent after npm install.
    if (!metadata.os?.includes(platform) || !metadata.cpu?.includes(process.arch)) continue;
    const vendor = join(directory, 'vendor');
    const filename = platform === 'win32' ? 'codex.exe' : 'codex';
    const candidates = readdirSync(vendor, {withFileTypes:true})
      .filter(entry => entry.isDirectory())
      .map(entry => join(vendor, entry.name, 'bin', filename))
      .filter(path => existsSync(path) && statSync(path).isFile());
    if (candidates.length !== 1) throw new Error('Augment bundled Codex is incomplete or ambiguous; reinstall Augment dependencies.');
    return candidates[0];
  }
  return undefined;
}
import { isAbsolute, join, resolve } from "node:path";

/** Discover native Codex installations without changing the user's PATH. */
export function findCodex(options: {
  env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; bundled?: boolean;
} = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const isFile = (path: string): boolean => {
    try { return statSync(path).isFile(); } catch { return false; }
  };
  if (env.AUGMENT_CODEX_BIN) {
    const path = resolve(env.AUGMENT_CODEX_BIN);
    if (!isFile(path)) throw new Error("AUGMENT_CODEX_BIN does not point to a file. Set it to the Codex executable's full path.");
    if (platform === "win32" && /\.(cmd|bat)$/i.test(path)) {
      throw new Error("AUGMENT_CODEX_BIN must point to codex.exe, not a .cmd or .bat launcher.");
    }
    return path;
  }
  const product=resolve(dirname(fileURLToPath(import.meta.url)),"../..");
  const runtime=options.bundled === false ? undefined : bundledCodex(platform,join(resolve(env.AUGMENT_DATA_DIR ?? product),"app/runtime/codex/package.json"));
  if(runtime)return runtime;
  const bundled = options.bundled === false ? undefined : bundledCodex(platform);
  if (bundled) return bundled;
  const pathValue = env.PATH ?? env.Path ?? "";
  const filename = platform === "win32" ? "codex.exe" : "codex";
  for (const directory of pathValue.split(platform === "win32" ? ";" : ":")) {
    // Skip implicit current-directory entries rather than executing arbitrary files there.
    const clean = directory.replace(/^"|"$/g, "");
    if (!clean || !isAbsolute(clean)) continue;
    const candidate = join(clean, filename);
    if (isFile(candidate)) return candidate;
  }
  if (platform === "win32" && env.LOCALAPPDATA) {
    const root = join(env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
    if (existsSync(root)) {
      const candidates = readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => join(root, entry.name, "codex.exe"))
        .filter(isFile)
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      if (candidates[0]) return candidates[0];
    }
  }
  throw new Error("Augment requires the Codex app or CLI. Install Codex and sign in with ChatGPT, then restart Augment. If discovery fails, set AUGMENT_CODEX_BIN to the executable's full path. Codex executable not found.");
}
