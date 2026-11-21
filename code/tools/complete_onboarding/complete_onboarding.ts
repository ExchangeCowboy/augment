import type { Tools } from "../../app/tools.ts";
import type { Arguments, ToolResult } from "../../app/types.ts";
import { fields } from "../../app/tool-validation.ts";
import { join, dirname } from "node:path";
import { completeOnboarding } from "./complete-onboarding.ts";
import { ONBOARDING_SKILL } from "../../app/tools.ts";
import { CONFIG_FILENAME } from "../../app/config.ts";
export async function execute(tools: Tools,args: Arguments): Promise<ToolResult> {
{
          fields(args, []);
          if (!tools.onboardingPending) throw new Error("Onboarding is not pending in this session.");
          const skill = await tools.skills.load(ONBOARDING_SKILL);
          if (tools.loaded.get(skill.name) !== skill.hash) throw new Error("Load the current personal-onboarding skill before completing onboarding in this turn.");
          const configRoot = join(dirname(tools.skills.root), "config");
          const data = await completeOnboarding(join(configRoot, CONFIG_FILENAME));
          tools.onboardingPending = false;
          return { ok: true, data };
        }
}
