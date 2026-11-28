import { join } from "node:path";
import { dataDirectory, initializeData, configureTemporaryDirectory } from "../../app/paths.ts";
import { loadConfig, CONFIG_FILENAME } from "../../app/config.ts";
import { Skills } from "../../app/skills.ts";
import { Tools } from "../../app/tools.ts";
import { loadHarness, loadGuidance } from "../../app/harness.ts";
import { createProvider } from "../../app/providers/index.ts";
import { dreamMemory } from "./tools/dream/dream.ts";
import { DiagnosticTrace, safeDiagnosticError } from "../../app/diagnostics.ts";
import { randomUUID } from "node:crypto";

export async function dreamProvider(productRoot: string, dataRoot: string, model?: string) {
  const config = await loadConfig(join(dataRoot,"config",CONFIG_FILENAME));
  const harness = await loadHarness(join(productRoot,"mods","dream","dream-harness.md"));
  return createProvider({...config.provider,...(model ? {model} : {})},{harness,compactionHarness:harness,dreamHarness:harness});
}
export async function runStandaloneDream(productRoot: string, id?: string): Promise<void> {
  const root=await dataDirectory(productRoot);
  await initializeData(productRoot,root); configureTemporaryDirectory(root);
  const config=await loadConfig(join(root,"config",CONFIG_FILENAME));
  const tools=new Tools({skills:new Skills(join(root,"skills"),join(root,"skills",".revisions")),cwd:join(root,"workspace"),settings:config.tools});
  await tools.lifecycle("launch");
  if (!tools.enabled("dream") || !tools.enabled("remember")) throw new Error("Dreaming is disabled in settings.");
  const {administrative}=await import('../remember/identity.ts');const admin=await administrative(tools,id);if(admin!==undefined){console.log(admin);return;}
  const provider=await dreamProvider(productRoot,root);
  try {
    const trace=new DiagnosticTrace(await tools.diagnostics(),{sessionId:tools.sessionId,providerId:randomUUID()}),started=performance.now();trace.emit("provider_ready_started",{providerKind:config.provider.type==="openai-compatible"?"http":"codex"});try{await provider.ready?.();trace.emit("provider_ready_completed",{providerKind:config.provider.type==="openai-compatible"?"http":"codex",durationMs:performance.now()-started});}catch(error){trace.emit("provider_ready_failed",{providerKind:config.provider.type==="openai-compatible"?"http":"codex",durationMs:performance.now()-started,error:safeDiagnosticError(error)});throw error;}
    const reports=await dreamMemory({tools,provider,id,guidance:await loadGuidance(join(productRoot,"mods","dream","dream.md")),maxBatches:Number(tools.toolConfig("dream").max_batches),onProgress:id=>console.log(`Processing dream ${id}`),onReport:report=>console.log(report)});
    const remaining=reports.filter(report=>!report.startsWith("Dream "));
    if(remaining.length)console.log(remaining.join("\n\n"));
  } finally { await provider.close?.(); }
}
