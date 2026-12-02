import type { Tools } from "../../../../app/tools.ts";
import type { Arguments, ToolResult } from "../../../../app/types.ts";
import { fields } from "../../../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { runCommand } from "./run-command.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          const { timeout_ms, private_input, ...commandArgs } = args;
          fields(commandArgs, Object.hasOwn(commandArgs, "goal") ? ["command", "goal"] : ["command"]);
          if (Object.hasOwn(args, "timeout_ms") && (typeof timeout_ms !== "number" || !Number.isInteger(timeout_ms) || timeout_ms < 1 || timeout_ms > 2147483647)) throw new Error("timeout_ms must be an integer from 1 to 2147483647 milliseconds.");
          if (tools.requiredCommandSkill) {
 if (!tools.enabled("load-skill")) throw Error("This operation requires the load-skill reader. Enable it in augment mods and restart; ordinary chat does not require it.");
            const current = await tools.skills.load(tools.requiredCommandSkill);
            if (tools.loaded.get(current.name) !== current.hash) {
              throw new Error(`Load the current ${current.name} skill with load-skill before running commands in this turn.`);
            }
          }
          const command = args.command as string;
          if(private_input!==undefined){
            const {withPrivateInput}=await import('../../../password-vault/process-input.ts');
            return withPrivateInput(tools,private_input,'process://local',undefined,(steps,valid)=>runCommand(command,tools.cwd,timeout_ms as number|undefined,tools.access(),tools.turnSignal,steps,valid));
          }
          return await runCommand(command, tools.cwd, timeout_ms as number | undefined, tools.access(),tools.turnSignal);
        }
}
