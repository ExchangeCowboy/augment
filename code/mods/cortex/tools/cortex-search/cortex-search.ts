import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import {searchDocuments} from "../../store.ts";

export async function execute(tools: Tools, args: Arguments): Promise<ToolResult> {
  if (Object.keys(args).some(key=>!["query"].includes(key))) throw Error("Use cortex-search with only documented arguments.");
  return {ok:true,data:searchDocuments(tools.root,args.query)};
}
