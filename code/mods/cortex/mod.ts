import type { Tools } from "../../app/tools.ts";
import type { Entry } from "../../app/types.ts";
import { recallQueries } from '../../app/recall-context.ts';

/** Disposable reference evidence, never durable history or compaction input. */
export async function onBeforeTurn(tools: Tools, query: string, context:readonly Entry[]=[]): Promise<Entry | undefined> {
    if (!tools.enabled("cortex") || tools.toolConfig("cortex").automatic === false) return undefined;
    try {
      const { searchDocuments } = await import("./store.ts");
      const queries=recallQueries(query,context);if(!queries.length)return undefined;
      const pages=queries.map(cue=>searchDocuments(tools.root,cue));
      const unique=new Map<string,typeof pages[number]['matches'][number]>();
      for(const page of pages)for(const match of page.matches)unique.set(match.path+':'+match.start_line,match);
      const data={matches:[...unique.values()].sort((a,b)=>b.score-a.score).slice(0,5),partial:pages.some(page=>page.partial)||unique.size>5,notice:pages[0].notice};
      if (!data.matches.length) return undefined;
      const content = JSON.stringify({ name: "cortex_reference", ok: true, data });
      if (content.length > 16000) throw new Error("Reference budget exceeded.");
      return { role: "tool", content };
    } catch {
      return { role: "tool", content: JSON.stringify({ name: "cortex_reference", ok: false,
        error: "Local reference unavailable; this is unknown, not proof of absence. Do not invent missing facts." }) };
    }
}
