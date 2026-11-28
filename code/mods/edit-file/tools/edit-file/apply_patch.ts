import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { fields } from "../../../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { applyPatch } from "./apply-patch.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, ["patch"]);
          return applyPatch(args.patch as string, tools.cwd, tools.access().settings.level===5?[]:[tools.soulFile, tools.userFile, tools.overrideFile, join(tools.root,"memory")],path=>tools.checkAccess(path,true));
        }
}
