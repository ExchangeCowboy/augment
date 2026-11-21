import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";

export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, ["name"]);
          const skill = await tools.skills.load(args.name as string);
          tools.loaded.set(skill.name, skill.hash);
          return { ok: true, data: skill };
        }
}
