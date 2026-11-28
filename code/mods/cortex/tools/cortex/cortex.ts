import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { readDocument, searchDocuments, createDocument, updateDocument } from "./store.ts";

export async function execute(tools: Tools, args: Arguments): Promise<ToolResult> {
  if (!tools.enabled("cortex")) throw new Error("Cortex is disabled.");
  const keys = args.action === "search" ? ["action", "query"] : args.action === "read" ? ["action", "path", "start_line", "start_column"] : args.action === "create" ? ["action", "path", "content"] : args.action === "update" ? ["action", "path", "revision", "old_text", "new_text"] : [];
  if (!keys.length || Object.keys(args).some(k => !keys.includes(k))) throw new Error("Use cortex search, read, create or update with only documented arguments.");
  const data = args.action === "search" ? searchDocuments(tools.root, args.query) : args.action === "read" ? readDocument(tools.root, args.path, args.start_line, args.start_column) : args.action === "create" ? createDocument(tools.root, args.path, args.content) : updateDocument(tools.root, args.path, args.revision, args.old_text, args.new_text);
  return { ok: true, data };
}
