import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { fields } from "../../../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { updateSoul } from "./update-soul.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, ["content"]);
          tools.checkAccess(tools.soulFile,true);
          return { ok: true, data: await updateSoul(tools.soulFile, args.content as string) };
        }
}
