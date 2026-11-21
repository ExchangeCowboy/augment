import { runProcess, shellCommand } from "../../app/process.ts";
import type { ToolResult } from "../../app/types.ts";

export async function runCommand(command: string, cwd: string, timeoutMs = 30_000): Promise<ToolResult> {
  if (command.length > 16_000) throw new Error("Command exceeds 16,000 characters.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) throw new Error("timeout_ms must be an integer from 1 to 2147483647 milliseconds.");
  const invocation = shellCommand(command);
  const result = await runProcess(invocation.executable, invocation.args, { cwd, timeoutMs });
  return { ok: result.exitCode === 0 && !result.timedOut, data: { ...result, timeout_ms: timeoutMs },
    ...(result.timedOut ? { error: "Shell process timed out. Side effects may already have occurred; do not retry blindly." } : {}) };
}
