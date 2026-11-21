import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Writable } from "node:stream";
import { Agent } from "./agent.ts";
import { Skills } from "./skills.ts";
import { Tools } from "./tools.ts";
import { Sessions } from "./session.ts";
import { createProvider } from "./providers/index.ts";
import { runSetup } from "./setup.ts";
import type { Provider } from "./types.ts";
import { DemoProvider } from "./providers/demo.ts";
import { CONFIG_FILENAME, loadConfig } from "./config.ts";
import { loadPersonality } from "./personality.ts";
import { ConsoleUI, interactiveTerminal } from "./console.ts";
import { loadGuidance, loadHarness } from "./harness.ts";
import { CONTEXT_LIMIT } from "./context.ts";
import { ConsoleInput } from "./console-input.ts";
import { dataDirectory, initializeData, configureTemporaryDirectory } from "./paths.ts";
import { SessionGate } from "./a2a-session-gate.ts";
import { maybeStartWebUI } from "./webui-lifecycle.ts";
import { ModRegistry } from "./mods.ts";


import { launchAvatar } from "./avatar.ts";
import { AvatarUI, avatarMessage } from "./avatar-protocol.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  demo: { type: "boolean", default: false },
  follow: { type:"boolean",default:false }, recent:{type:"string"},channel:{type:"string"},peer:{type:"string"},
  "avatar-stdio": { type: "boolean", default: false },
  "require-command-skill": { type: "boolean", default: false }, help: { type: "boolean", default: false },
  prompt: { type: "string" }, model: { type: "string" }, session: { type: "string" }, cwd: { type: "string" },
} });
if (positionals.length > (positionals[0] === "a2a-reconcile" ? 6 : positionals[0] === "dream" ? 2 : 1) || (positionals.length >= 1 && !["chat", "webui", "setup", "dream", "voice", "avatar", "serve", "backchatter", "a2a-reconcile", "restart"].includes(positionals[0]))) {
  console.error(`Unknown command: ${positionals.join(" ")}. Use augment chat or augment --help.`);
  process.exitCode = 1;
} else if (values.help) {
  console.log(`Augment 0.12.0-alpha\n
augment chat [--prompt "message"] [--session name] [--model model-id]
            [--cwd directory] [--require-command-skill]
augment chat --demo
augment webui [--demo]
augment setup
augment restart
augment dream [dream-id]
augment voice [--demo]
augment serve [--demo]
augment a2a-reconcile outbound peer messageId taskId "evidence"
augment a2a-reconcile inbound taskId terminalState "evidence"
augment backchatter [--follow] [--recent count] [--channel name] [--peer name]

Commands: chat, webui, voice, setup, restart, dream, serve, backchatter. Running augment without a command also starts chat.
restart restarts running Augment systemd user services on this machine only.
It does not start stopped services or restart interactive/unmanaged sessions; close and reopen those.
webui serves native password-protected browser chat on the private LAN at port 9007.
config/webui.toml selects the private bind and exact allowed host authorities.
Normal interactive chat also starts it; webui = false prevents loading it.
Prompt, demo, voice, setup, dream and A2A-only commands do not start the browser listener.
serve explicitly starts the commissioned loopback A2A service; --demo is an offline runner fixture.
backchatter is a read-only, model-free view of local channel copies; it cannot send work.
The former augment avatar command remains an alias for augment voice.
In chat: /dream processes daily experience; /dream <id> reconsiders a retained batch.

Select a provider and tool permissions with augment setup (no model connection needed).
The default Codex provider reuses ChatGPT login. HTTP providers use explicit configuration.
Model: provider.model in the data directory's config/augment.toml; --model overrides it for one launch.
Tools are discovered under tools/ and startup-enabled Mods. Configure each tool in config/<toolname>.toml.
All belongings live inside this installation. AUGMENT_DATA_DIR can select an isolated root.
--require-command-skill enables the optional, version-checked prerequisite.
Every launch starts an empty conversation. --session labels a new transcript; it does not resume one.
Set AUGMENT_CODEX_BIN to the Codex executable if it is not on PATH.`);
} else if (positionals[0] === "restart") {
  try {
    if (Object.entries(values).some(([key, value]) => key !== "help" && value !== false && value !== undefined)) throw new Error("augment restart does not accept chat or viewer options.");
    const { restartCommand } = await import("./restart.ts");
    if (!restartCommand()) process.exitCode = 1;
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if(positionals[0]==="webui") {
  let web: Awaited<ReturnType<typeof maybeStartWebUI>>;
  try {
    if(values.prompt||values.session||values.cwd||values["avatar-stdio"]||values["require-command-skill"]||values.follow||values.recent||values.channel||values.peer)throw new Error("webui accepts only --demo and --model");
    const dataRoot=await dataDirectory(root);await initializeData(root,dataRoot);configureTemporaryDirectory(dataRoot);
    const config=await loadConfig(join(dataRoot,"config",CONFIG_FILENAME));
    const mods=new ModRegistry(join(root,"Mods"),join(dataRoot,"config"));
    if(values.model)config.provider={...config.provider,model:values.model};
    web=await maybeStartWebUI({root,dataRoot,config,mods,...(values.demo?{providerFactory:()=>new DemoProvider()}:{})});
    if(!web)throw new Error("Web UI disabled by webui = false; no listener started.");
    console.log(`Augment web UI: ${web.url}${values.demo?" (offline DemoProvider)":""}\nInitial owner password file: ${web.passwordFile}`);
    await new Promise<void>(resolve=>{const stop=()=>{process.off('SIGINT',stop);process.off('SIGTERM',stop);resolve();};process.once('SIGINT',stop);process.once('SIGTERM',stop);});
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
  finally{await web?.close();}
} else if(positionals[0]==="a2a-reconcile") {
  try {
    if(Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined))throw new Error("Reconciliation accepts only its documented positional arguments");
    const {reconcileCommand}=await import("./a2a-cli.ts");await reconcileCommand(await dataDirectory(root),positionals.slice(1));
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
} else if(positionals[0]==="serve"||positionals[0]==="backchatter") {
  try {
    if(values.prompt||values.model||values.session||values.cwd||values["avatar-stdio"]||values["require-command-skill"])throw new Error("A2A commands do not accept chat options");
    const selected=await dataDirectory(root);
    if(positionals[0]==="serve") {
      if(values.follow||values.recent||values.channel||values.peer)throw new Error("serve does not accept viewer options");
      const {serveCommand}=await import("./a2a-cli.ts");await serveCommand(root,selected,values.demo);
    }else {
      if(values.demo)throw new Error("backchatter does not invoke a provider, including demo");
      const {ToolRegistry}=await import("./tool-registry.ts");const registry=new ToolRegistry(join(root,"tools"),join(selected,"config"));
      const {loadA2AConfig}=await import("../tools/a2a/config.ts");const config=loadA2AConfig(selected);
      if(!registry.enabled("a2a")||!config.backchatter_enabled)throw new Error("A2A or Backchatter disabled");
      const {backchatterView,viewerSettings}=await import("./backchatter-cli.ts");const viewer=viewerSettings(selected);
      const stop=new AbortController(),abort=()=>stop.abort();process.once("SIGINT",abort);process.once("SIGTERM",abort);
      try{await backchatterView(selected,{limit:Number(values.recent??viewer.limit),channel:values.channel??viewer.channel,peer:values.peer??viewer.peer,follow:values.follow||viewer.follow},stop.signal);}
      finally{process.off("SIGINT",abort);process.off("SIGTERM",abort);}
    }
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
} else if (positionals[0] === "voice" || positionals[0] === "avatar") {
  try { await launchAvatar(root, values.demo); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if (positionals[0] === "dream") {
  try {
    const selected=await dataDirectory(root); await initializeData(root,selected);
    const settings=await loadConfig(join(selected,"config",CONFIG_FILENAME));
    const available=new Tools({skills:new Skills(join(selected,"skills"),join(selected,"skills",".revisions")),cwd:join(selected,"workspace"),settings:settings.tools});
    if (!available.enabled("dream") || !available.enabled("memory_indexer")) throw new Error("Dreaming is disabled in settings.");
    const { runStandaloneDream } = await import("../tools/dream/runtime.ts"); await runStandaloneDream(root, positionals[1]);
  }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if (positionals[0] === "setup") {
  if (Object.entries(values).some(([key, value]) => key !== "help" && value !== false && value !== undefined)) {
    console.error("augment setup does not accept chat options."); process.exitCode = 1;
  } else if (!stdin.isTTY) {
    console.error("augment setup requires an interactive terminal. Edit config/augment.toml for unattended setup."); process.exitCode = 1;
  } else {
    const terminal = createInterface({ input: stdin, output: stdout });
    try {
      const dataRoot = await dataDirectory(root);
      await initializeData(root, dataRoot);
      await runSetup(join(dataRoot, "config", CONFIG_FILENAME), question => terminal.question(question), console.log);
    }
    catch (error) { console.error(error instanceof Error ? error.message : "Setup cancelled."); process.exitCode = 1; }
    finally { terminal.close(); }
  }
} else {
  let activeProvider: Provider | undefined;
  let web: Awaited<ReturnType<typeof maybeStartWebUI>>;
  let ownerGate:SessionGate|undefined, ownerLease:string|undefined;
  try {
    const dataRoot = await dataDirectory(root);
    await initializeData(root, dataRoot);
    configureTemporaryDirectory(dataRoot);
    ownerGate=new SessionGate(dataRoot);ownerLease=ownerGate.enterOwner();
    const config = await loadConfig(join(dataRoot, "config", CONFIG_FILENAME));
    const mods = new ModRegistry(join(root,"Mods"),join(dataRoot,"config"));
    if(!values.demo&&!values.prompt&&!values["avatar-stdio"]){
      try{web=await maybeStartWebUI({root,dataRoot,mods,config:{...config,provider:{...config.provider,...(values.model?{model:values.model}:{})}}});if(web)console.log(`Augment web UI: ${web.url}\nInitial owner password file: ${web.passwordFile}`);}
      catch(error){console.error(`Web UI unavailable: ${error instanceof Error?error.message:String(error)}. Console chat remains available.`);}
    }

    const harness = await loadHarness(join(root, "app", "prompts", "harness.md"));
    const compactionHarness = await loadHarness(join(root, "app", "prompts", "compaction.md"));
    const memoryHarness = await loadHarness(join(root, "tools", "memory_indexer", "memory-extraction.md"));
    const runtimeGuidance = {
      compacted: await loadGuidance(join(root, "app", "prompts", "runtime", "compacted.md")),
      exhausted: await loadGuidance(join(root, "app", "prompts", "runtime", "decision-limit.md")),
    };
    const model = values.model ?? config.provider.model;
    const provider: Provider = values.demo ? new DemoProvider() : createProvider({ ...config.provider, model }, { harness, compactionHarness, memoryHarness });
    activeProvider = provider;
    const interactive = !values.demo && !values.prompt && interactiveTerminal();
    const ui = values["avatar-stdio"] ? new AvatarUI() : new ConsoleUI(interactive);
    const skills = new Skills(join(dataRoot, "skills"), join(dataRoot, "skills", ".revisions"));
    const tools = new Tools({ skills, cwd: resolve(values.cwd ?? join(dataRoot,"workspace")), settings: config.tools,
      memory: config.memory,
      search: config.search,
      webRead: config.web_read,
      firstRun: !values.demo && config.onboarding?.first_run,
      requiredCommandSkill: values["require-command-skill"] ? "command-runner-use" : undefined, mods });
    await tools.lifecycle("launch");
    await provider.ready?.();
    const personality = await loadPersonality(join(dataRoot, "identity"),join(dataRoot,"memory","memory.md"));
    if (!values.demo) for (const report of tools.experiences.reports(true)) ui.notice(report.state === "complete" ? `Dream ${report.id}: ${report.report}` : `Dream ${report.id} is unfinished. Use /dream ${report.id} to resume.`);
    const sessions = new Sessions(join(dataRoot, "memory", "history"), tools.experiences);
    const sessionLabel = values.session ?? (values.demo ? "demo" : "default");
    let { name: session, history } = await sessions.start(sessionLabel);
    tools.memories.activeSession = session;
    const agent = new Agent({
      provider,
      tools, history, personality, maxSteps: config.agent?.max_decisions,
      compactAt: config.context?.compact_at_characters,
      promptOverhead: Math.max(harness.length, compactionHarness.length),
      runtimeGuidance,
      refreshPersonality: () => loadPersonality(join(dataRoot, "identity"),join(dataRoot,"memory","memory.md")),
      onEvent: event => ui.event(event),
    });
    if (!values.demo && !values.prompt) ui.enableDock(model ?? "Codex default", () => agent.runs);
    if (!values.demo && !values.prompt) ui.banner(model ?? "Codex default", tools.specs().map(tool => tool.name),
      { cwd: tools.cwd, contextLimit: CONTEXT_LIMIT, compactAt: agent.context.compactAt, sessionLabel });
    if (tools.onboardingPending) {
      ui.begin();
      try { ui.reply((await agent.startOnboarding())!, agent.runs.at(-1)); }
      catch (error) { ui.error(error); process.exitCode = 1; }
      finally { ui.stop(); await sessions.save(session, agent.history, agent.runs); }
    }
    async function turn(message: string): Promise<void> {
      ui.begin();
      try { ui.reply(await agent.run(message), agent.runs.at(-1)); }
      catch (error) { ui.error(error); process.exitCode = 1; }
      finally { ui.stop(); await sessions.save(session, agent.history, agent.runs); }
    }
    async function runDream(id?: string): Promise<void> {
      ui.begin();
      try {
        await sessions.save(session, agent.history, agent.runs);
        if (!tools.enabled("dream") || !tools.enabled("memory_indexer")) throw new Error("Dreaming is disabled in settings.");
        const { dreamProvider }=await import("../tools/dream/runtime.ts");
        const { dreamMemory }=await import("../tools/dream/dream.ts");
        const dreamModel = await dreamProvider(root,dataRoot,model);
        try {
        const reports = await dreamMemory({tools,provider:dreamModel,id,guidance:await loadGuidance(join(root,"tools","dream","dream.md")),maxBatches:Number(tools.toolConfig("dream").max_batches),onProgress:id=>ui.notice(`Processing dream ${id}`)});
        for (const report of reports) ui.notice(report);
        } finally { await dreamModel.close?.(); }
      } catch (error) { ui.error(error); }
      finally { ui.stop(); }
    }
    if (process.exitCode) {
      // A failed startup must not silently bypass required onboarding.
    } else if (values["avatar-stdio"]) {
      const input = createInterface({ input: stdin, crlfDelay: Infinity });
      (ui as AvatarUI).send("ready");
      try {
        for await (const line of input) {
          let message: string;
          try { message = avatarMessage(line); }
          catch (error) { ui.error(error); continue; }
          if (message === "/exit") break;
          if (message === "/new") {
            await sessions.save(session, agent.history, agent.runs);
            await tools.lifecycle("new");
            const fresh = await sessions.start(sessionLabel);
            session = fresh.name; tools.memories.activeSession = session;
            agent.resetConversation(fresh.history); ui.notice("New conversation.");
          } else await turn(message);
          (ui as AvatarUI).send("ready");
        }
      } finally { input.close(); await sessions.save(session, agent.history, agent.runs); }
    } else if (values.demo || values.prompt) {
      await turn(values.prompt ?? "Run the offline plumbing demo.");
    } else {
      let terminal: ReturnType<typeof createInterface>;
      let redrawQueued = false;
      const editorOutput = new Writable({ write(chunk, _encoding, callback) {
        if (!ui.docked) stdout.write(chunk);
        else if (!redrawQueued) {
          redrawQueued = true;
          queueMicrotask(() => { redrawQueued = false; ui.updateInput(terminal.line, terminal.cursor); });
        }
        callback();
      } });
      Object.assign(editorOutput, { isTTY: true, columns: 10000 });
      const dockInput = ui.docked ? new ConsoleInput(direction => ui.scrollHistory(direction)) : undefined;
      if (dockInput) {
        Object.assign(dockInput, { isTTY: stdin.isTTY, setRawMode: (mode: boolean) => stdin.setRawMode(mode) });
        stdin.pipe(dockInput);
      }
      const editorInput = dockInput ?? stdin;
      terminal = createInterface({ input: editorInput, output: ui.docked ? editorOutput : stdout, terminal: ui.docked ? true : undefined });
      const onKey = (_text: string, key: { name?: string }) => {
        if (key?.name === "pageup") ui.pageHistory(1);
        if (key?.name === "pagedown") ui.pageHistory(-1);
      };
      if (ui.docked) editorInput.on("keypress", onKey);
      try {
        while (true) {
          let message: string;
          ui.readyForInput();
          try { message = (await terminal.question(ui.prompt())).trim(); } catch { break; }
          ui.acceptInput(message);
          if (message === "/exit") break;
          if (message === "/dream" || message.startsWith("/dream ") || message === "/memory") {
            terminal.pause();
            try { await runDream(message.startsWith("/dream ") ? message.slice(7).trim() : undefined); }
            finally { terminal.resume(); }
            continue;
          }
          if (message === "/help") { ui.help(); ui.notice("/dream  process daily experience; /dream <id>  reconsider a retained dream. /memory is an alias."); continue; }
          if (message === "/usage") { ui.usage(agent.runs); continue; }
          if (message === "/status") {
            ui.status(model ?? "Codex default", tools.specs().map(tool => tool.name), tools.cwd, CONTEXT_LIMIT, agent.context.compactAt);
            continue;
          }
          if (message === "/new") {
            try {
              await sessions.save(session, agent.history, agent.runs);
              await tools.lifecycle("new");
              const fresh = await sessions.start(sessionLabel);
              session = fresh.name;
              tools.memories.activeSession = session;
              agent.resetConversation(fresh.history);
              ui.newChat();
            } catch (error) { ui.error(error); }
            continue;
          }
          if (message) {
            terminal.pause();
            try { await turn(message); } finally { terminal.resume(); }
          }
        }
      } finally {
        editorInput.off("keypress", onKey); ui.goodbye(); terminal.close(); editorOutput.destroy();
        if (dockInput) { stdin.unpipe(dockInput); dockInput.destroy(); stdin.pause(); }
      }
    }
  } catch (error) {
    if (values["avatar-stdio"]) new AvatarUI().error(error);
    else console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    await web?.close();
    await activeProvider?.close?.();
    if(ownerLease)ownerGate?.leaveOwner(ownerLease);
    ownerGate?.close();
  }
}
