import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { fields } from "../../../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { updateUserProfile } from "../../profile.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, ["content"]);
          tools.checkAccess(tools.userFile,true);
          return { ok: true, data: await updateUserProfile(tools.userFile, args.content as string) };
        }
}
