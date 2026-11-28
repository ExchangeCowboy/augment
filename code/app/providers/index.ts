import type { Provider } from "../types.ts";
import type { ProviderSettings } from "../config.ts";
import { CodexProvider } from "./codex.ts";
import { HttpProvider } from "./http.ts";

export type Harnesses = { harness: string; compactionHarness: string; dreamHarness?: string };
export function createProvider(settings: ProviderSettings, harnesses: Harnesses): Provider {
  switch (settings.type ?? "codex") {
    case "codex": return new CodexProvider({ ...harnesses, model: settings.model });
    case "openai-compatible": return new HttpProvider(settings, harnesses);
    default: throw new Error("Unknown provider type.");
  }
}
