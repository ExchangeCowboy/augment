import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { webRead } from "./web-read.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          const { offset, ...rest } = args;
          fields(rest, ["url"]);
          if (Object.hasOwn(args, "offset") && (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)) throw new Error("web_read offset must be a nonnegative safe integer.");
          return webRead(args.url as string, tools.webReadSettings, tools.webReadFetch, offset as number | undefined);
        }
}
