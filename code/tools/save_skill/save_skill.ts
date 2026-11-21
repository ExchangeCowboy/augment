import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";

export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, ["name", "description", "body"]);
          const skill = await tools.skills.save(args.name as string, args.description as string, args.body as string);
          tools.loaded.delete(skill.name);
          return { ok: true, data: { name: skill.name, hash: skill.hash, saved: true } };
        }
}
