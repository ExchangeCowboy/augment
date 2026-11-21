import { join } from "node:path";
import { dataDirectory, initializeData, configureTemporaryDirectory } from "../../app/paths.ts";
import { loadConfig, CONFIG_FILENAME } from "../../app/config.ts";
import { Skills } from "../../app/skills.ts";
import { Tools } from "../../app/tools.ts";
import { loadHarness, loadGuidance } from "../../app/harness.ts";
import { createProvider } from "../../app/providers/index.ts";
import { dreamMemory } from "./dream.ts";

export async function dreamProvider(productRoot: string, dataRoot: string, model?: string) {
  const config = await loadConfig(join(dataRoot,"config",CONFIG_FILENAME));
  const harness = await loadHarness(join(productRoot,"tools","dream","dream-harness.md"));
  return createProvider({...config.provider,...(model ? {model} : {})},{harness,compactionHarness:harness,memoryHarness:harness});
}
export async function runStandaloneDream(productRoot: string, id?: string): Promise<void> {
  const root=await dataDirectory(productRoot);
  await initializeData(productRoot,root); configureTemporaryDirectory(root);
  const config=await loadConfig(join(root,"config",CONFIG_FILENAME));
  const tools=new Tools({skills:new Skills(join(root,"skills"),join(root,"skills",".revisions")),cwd:join(root,"workspace"),settings:config.tools,memory:config.memory});
  if (!tools.enabled("dream") || !tools.enabled("memory_indexer")) throw new Error("Dreaming is disabled in settings.");
  const provider=await dreamProvider(productRoot,root);
  try {
    await provider.ready?.();
    const reports=await dreamMemory({tools,provider,id,guidance:await loadGuidance(join(productRoot,"tools","dream","dream.md")),maxBatches:Number(tools.toolConfig("dream").max_batches),onProgress:id=>console.log(`Processing dream ${id}`)});
    console.log(reports.join("\n\n"));
  } finally { await provider.close?.(); }
}
