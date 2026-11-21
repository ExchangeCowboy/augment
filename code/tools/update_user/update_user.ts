import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { updateMemory } from "../update_memory/update-memory.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, ["content"]);
          return { ok: true, data: await updateMemory(tools.userFile, args.content as string) };
        }
}
