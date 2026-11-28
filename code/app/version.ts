import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const app = dirname(fileURLToPath(import.meta.url));
export function versionIdentity(directory = app): { title: string; details: string } {
  const policy = JSON.parse(readFileSync(join(directory, "version-policy.json"), "utf8"));
  const stage = policy.stage ?? "";
  const label = `Augment ${policy.marketingVersion}${stage ? ` ${stage}` : ""}`;
  // A checkout must never inherit an installed identity, even with a stray stamp.
  const source = existsSync(join(directory, "..", "package.json"));
  if (!source) {
    try {
      const info = JSON.parse(readFileSync(join(directory, "build-info.json"), "utf8"));
      if (info.schema !== 1 || !Number.isSafeInteger(info.build) || info.build < 1 ||
          !/^[a-f0-9]{40}$/.test(info.sourceCommit) || !/^[a-f0-9]{64}$/.test(info.sourceInputsSha256) ||
          info.marketingVersion !== policy.marketingVersion || (info.stage ?? "") !== stage) throw Error("Invalid build identity");
      const title = `${label} · Build ${info.build}`;
      return { title, details: `${title}\nSource commit: ${info.sourceCommit}\nSource inputs SHA256: ${info.sourceInputsSha256}` };
    } catch { /* Missing or malformed provenance is unknown, not package.json's alpha version. */ }
  }
  const title = `${label} · ${source ? "Source/dev · Build unassigned" : "Build unknown (unstamped runtime)"}`;
  return { title, details: title };
}

/** Owner-local command; never delegates to the agent/provider. */
export function ownerVersion(message: string, notice: (text: string) => void): boolean {
  if (message.trim() !== "/version") return false;
  notice(versionIdentity().details);
  return true;
}
