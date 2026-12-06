import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import {updateDocument} from "../../store.ts";

export async function execute(tools: Tools, args: Arguments): Promise<ToolResult> {
  if (Object.keys(args).some(key=>!["path", "revision", "old_text", "new_text"].includes(key))) throw Error("Use cortex-update with only documented arguments.");
  return {ok:true,data:updateDocument(tools.root,args.path,args.revision,args.old_text,args.new_text)};
}
