import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import {createDocument} from "../../store.ts";

export async function execute(tools: Tools, args: Arguments): Promise<ToolResult> {
  if (Object.keys(args).some(key=>!["path", "content"].includes(key))) throw Error("Use cortex-create with only documented arguments.");
  return {ok:true,data:createDocument(tools.root,args.path,args.content)};
}
