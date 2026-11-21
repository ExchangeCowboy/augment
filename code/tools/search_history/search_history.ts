import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { searchHistory } from "./search-history.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
return { ok: true, data: await searchHistory(join(dirname(tools.skills.root), "memory", "history"), args, tools.memories.excludedSessionPrefixes) };
}
