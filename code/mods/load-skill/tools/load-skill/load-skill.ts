import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";

export async function execute(tools: Tools, args: Arguments): Promise<ToolResult> {
  if (Object.keys(args).length !== 1 || typeof args.name !== "string" || !args.name.trim()) throw Error("Expected nonempty string argument: name.");
  const skill = await tools.skills.load(args.name);
  tools.loaded.set(skill.name, skill.hash);
  return { ok: true, data: skill };
}
