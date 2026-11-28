import type { Tools } from "../../app/tools.ts";
import type { Entry } from "../../app/types.ts";

/** Disposable reference evidence, never durable history or compaction input. */
export async function onBeforeTurn(tools: Tools, query: string): Promise<Entry | undefined> {
    if (!tools.enabled("cortex") || tools.toolConfig("cortex").automatic === false) return undefined;
    try {
      const { searchDocuments } = await import("./tools/cortex/store.ts");
      const data = searchDocuments(tools.root, query.slice(0, 2000));
      if (!data.matches.length) return undefined;
      const content = JSON.stringify({ name: "cortex_reference", ok: true, data });
      if (content.length > 16000) throw new Error("Reference budget exceeded.");
      return { role: "tool", content };
    } catch {
      return { role: "tool", content: JSON.stringify({ name: "cortex_reference", ok: false,
        error: "Local reference unavailable; this is unknown, not proof of absence. Do not invent missing facts." }) };
    }
}
