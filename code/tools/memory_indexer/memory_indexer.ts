import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";

export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          const data = await tools.memories.index(args);
          if (args.action === "defer" && data && "deferred_ids" in data && Array.isArray(data.deferred_ids)) for (const id of data.deferred_ids) tools.deferredMemoryQuestions.add(id);
          return { ok: true, data };
        }
}
