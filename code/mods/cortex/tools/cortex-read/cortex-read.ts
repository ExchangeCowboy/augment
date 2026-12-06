import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import {readDocument} from "../../store.ts";

export async function execute(tools: Tools, args: Arguments): Promise<ToolResult> {
  if (Object.keys(args).some(key=>!["path", "start_line", "start_column"].includes(key))) throw Error("Use cortex-read with only documented arguments.");
  return {ok:true,data:readDocument(tools.root,args.path,args.start_line,args.start_column)};
}
