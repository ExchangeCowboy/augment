import { runProcess } from "../../../../app/process.ts";
import type { ToolResult } from "../../../../app/types.ts";

export async function runCommand(command: string, cwd: string, timeoutMs = 30_000, policy?: import("../../../../app/access.ts").AccessPolicy, signal?:AbortSignal, privateInput?:import('../../../../app/process-input.ts').PrivateProcessInput[],inputValid?:()=>boolean): Promise<ToolResult> {
  if (command.length > 16_000) throw new Error("Command exceeds 16,000 characters.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) throw new Error("timeout_ms must be an integer from 1 to 2147483647 milliseconds.");
  if(!policy)throw Error("run-command requires an access policy.");
  const invocation = policy.shell(command,cwd);
  const result = await runProcess(invocation.executable, invocation.args, { cwd, timeoutMs, env:invocation.env, signal,privateInput,inputValid });
  return { ok: result.exitCode === 0 && !result.timedOut && !result.interrupted&&!result.credentialChanged, data: { ...result, timeout_ms: timeoutMs },
    ...(result.credentialChanged?{error:'Selected credential changed. Process interrupted; side effects may have occurred. Inspect state; do not replay.'}:{}),
    ...(result.interrupted?{error:'Shell process group interrupted and reaped. Side effects may already have occurred, including external or detached work; inspect before retrying.'}:{}),
    ...(result.timedOut ? { error: "Shell process timed out. Side effects may already have occurred; do not retry blindly." } : {}) };
}
