import { parseArgs } from "node:util";
import { versionIdentity, ownerVersion } from "./version.ts";
import { fileURLToPath } from "node:url";
import { loadPersonalName } from "./personal-name.ts";
import { closeReviews } from "./skill-learning.ts";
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
import { CONFIG_FILENAME, loadConfig, providerConfigured, CONFIG_GUIDANCE } from "./config.ts";
import { loadPersonality } from "./personality.ts";
import { ConsoleUI, interactiveTerminal } from "./console.ts";
import { handlePermission, renderAccess } from "./access.ts";
import { handleSkin } from "./skins.ts";
import { loadGuidance, loadHarness } from "./harness.ts";
import { CONTEXT_LIMIT } from "./context.ts";
import { ConsoleInput } from "./console-input.ts";
import { ConsoleComposer, composerModes, composerReset } from './console-composer.ts';
import { TurnInterrupted } from './turn-interruption.ts';
import { dataDirectory, initializeData, configureTemporaryDirectory } from "./paths.ts";
import { SessionGate, ServiceLock } from "./a2a-session-gate.ts";
import type { maybeStartWebUI } from "./webui-lifecycle.ts";
import { ModRegistry } from "./mods.ts";
import { updateAdmission, gracefulChat } from './update-lifecycle.ts';
import { DiagnosticTrace, safeDiagnosticError } from "./diagnostics.ts";
import { randomUUID } from "node:crypto";


import { launchAvatar } from "./avatar.ts";
import { AvatarUI, avatarMessage } from "./avatar-protocol.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  demo: { type: "boolean", default: false },
  version: { type: "boolean", default: false },
  follow: { type:"boolean",default:false }, recent:{type:"string"},channel:{type:"string"},peer:{type:"string"},
  "avatar-stdio": { type: "boolean", default: false },
  "require-command-skill": { type: "boolean", default: false }, help: { type: "boolean", default: false },
  prompt: { type: "string" }, model: { type: "string" }, session: { type: "string" }, cwd: { type: "string" },
} });
const versionOnly = values.version || positionals[0] === "version" || ((positionals.length === 0 || positionals[0] === "chat") && values.prompt?.trim() === "/version");
if(!values.help&&!versionOnly&&!process.env.AUGMENT_PREPARE_ONLY&&positionals[0]!=="backup"){
 try{updateAdmission(root);if(process.env.AUGMENT_DATA_DIR)updateAdmission(resolve(process.env.AUGMENT_DATA_DIR));}catch(error){console.error(error instanceof Error?error.message:String(error));process.exit(1);}
}
if (versionOnly) {
  console.log(versionIdentity().details);
} else if (positionals.length > (positionals[0] === "a2a-reconcile" ? 6 : positionals[0] === "daemon" ? 3 : positionals[0] === "dream" ? 3 : ["diagnostics","backup","restore","reset"].includes(positionals[0]) ? 2 : 1) || (positionals.length >= 1 && !["chat", "daemon", "webui", "config", "mods", "diagnostics", "setup", "dream", "voice", "avatar", "serve", "backchatter", "a2a-reconcile", "restart", "uninstall", "backup", "restore", "reset"].includes(positionals[0]))) {
  console.error(`Unknown command: ${positionals.join(" ")}. Use augment chat or augment --help.`);
  process.exitCode = 1;
} else if (values.help) {
  console.log(`${versionIdentity().title}\n
augment --version | augment version
augment chat [--prompt "message"] [--session name] [--model model-id]
            [--cwd directory] [--require-command-skill]
augment chat --demo
augment webui [--demo]
augment config
augment mods
augment diagnostics [status | report | recent]
augment daemon [status | submit "message" | task id]
augment setup (legacy editor)
augment restart
augment reset memory | identity | all
augment backup [parent-directory]
augment restore <backup-folder>
augment uninstall
augment dream [dream-id]
augment voice [--demo]
augment serve [--demo]
augment a2a-reconcile outbound peer messageId taskId "evidence"
augment a2a-reconcile inbound taskId terminalState "evidence"
augment backchatter [--follow] [--recent count] [--channel name] [--peer name]

Commands: chat, daemon, webui, voice, config, mods, diagnostics, setup, restart, reset, backup, restore, uninstall, dream, serve, backchatter. Running augment without a command also starts chat.
reset memory clears mainmemory/custom skills/Cortex and learning reviews; WebUI state and metrics stay.
reset identity restores identity/ only; reset all also clears owned workspace, WebUI state, metrics and A2A/teaching history.
All resets require direct owner confirmation and idle runtimes; credentials, backups and ALL settings stay.
backup captures this whole installation, including code/dependencies and all belongings, excluding backup/ and live coordination endpoints. Default parent: backup/.
restore validates first, asks the owner once (default No), keeps rollback and the backup collection, stops services and requires a fresh chat.
If Augment is lost, reinstall first, then restore. No OS, service or external provider authentication is backed up.
daemon runs the owner-local background task dispatcher (normally managed by augment.service).
daemon status/task are model-free; submit explicitly queues a normal model/tool turn, which can incur provider costs.
No automatic task submission, peer commissioning or model server is started. Configured normal services include WebUI unless webui = false; native configured skill-review behavior is retained.
uninstall asks once (default No) before removing this recorded installation and its belongings.
restart restarts running Augment systemd user services on this machine only.
It does not start stopped services or restart interactive/unmanaged sessions; close and reopen those.
webui serves native browser chat on the private LAN at port 9007; login is configurable (off for new installs).
config/webui.toml selects the private bind and exact allowed host authorities.
Configured daemon/serve services and explicit webui start the browser listener; webui = false disables it.
Terminal chat (including prompt and demo) never loads the WebUI listener.
serve explicitly starts the commissioned loopback A2A service; --demo is an offline runner fixture.
backchatter is a read-only, model-free view of local channel copies; it cannot send work.
The former augment avatar command remains an alias for augment voice.
In chat: /dream indexes recorded sources; /dream <id> reconsiders a retained batch.
/permission lists access levels; /permission 1–5 saves and applies the selected policy.
/onboarding starts guided setup; /onboarding confirm saves a reviewed proposal; /onboarding cancel leaves saved setup unchanged.

Fresh installs have no model provider. Run augment config to configure Augment
with the interactive provider configuration. augment setup remains the legacy editor.
An explicitly selected Codex provider reuses ChatGPT login. HTTP providers use explicit configuration.
Model: provider.model in the data directory's config/augment.toml; --model overrides it for one launch.
Tools are discovered under tools/ and startup-enabled Mods. Configure each tool in config/<toolname>.toml.
All belongings live inside this installation. AUGMENT_DATA_DIR can select an isolated root.
Tool guides are optional reference; tool dispatch does not require prior skill reading.
--require-command-skill is accepted for compatibility and has no gating effect; guides are optional.
Every launch starts an empty conversation. --session labels a new transcript; it does not resume one.
Set AUGMENT_CODEX_BIN to the Codex executable if it is not on PATH.`);
} else if(positionals[0]==="reset"){
 try{
  if(Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined))throw Error("augment reset accepts only memory, identity or all; no confirmation bypass.");
  const {resetCommand}=await import("./reset.ts");await resetCommand(root,positionals[1]);
 }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
} else if (positionals[0] === "uninstall") {
  try {
    if (Object.entries(values).some(([key, value]) => key !== "help" && value !== false && value !== undefined)) throw new Error("augment uninstall does not accept options.");
    const { uninstallCommand } = await import("./uninstall.ts");
    await uninstallCommand(root);
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if (positionals[0] === "daemon") {
  const shutdown=gracefulChat(root);
  try {
    if(Object.entries(values).some(([key,value])=>!['help','demo'].includes(key)&&value!==false&&value!==undefined))throw new Error('daemon accepts only its control arguments or --demo for offline execution.');
    const data=await dataDirectory(root);await initializeData(root,data);
    const {backgroundCommand}=await import('./background.ts');await backgroundCommand(root,data,positionals.slice(1),values.demo,stop=>shutdown.input(stop));
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
  finally{shutdown.close();}
} else if (["backup","restore"].includes(positionals[0])) {
  try {
    if (await dataDirectory(root)!==root) throw Error('Whole-installation recovery requires this installation data root; unset AUGMENT_DATA_DIR.');
    if (Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined)) throw Error('Backup/restore do not accept chat options.');
    const {recoveryCommand}=await import('./backup.ts');await recoveryCommand(root,positionals);
  } catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
} else if (positionals[0] === "restart") {
  try {
    if (Object.entries(values).some(([key, value]) => key !== "help" && value !== false && value !== undefined)) throw new Error("augment restart does not accept chat or viewer options.");
    const { restartCommand } = await import("./restart.ts");
    if (!restartCommand()) process.exitCode = 1;
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if(positionals[0]==="webui") {
  const shutdown=gracefulChat(root);
  let web: Awaited<ReturnType<typeof maybeStartWebUI>>;
  try {
    if(values.prompt||values.session||values.cwd||values["avatar-stdio"]||values["require-command-skill"]||values.follow||values.recent||values.channel||values.peer)throw new Error("webui accepts only --demo and --model");
    const dataRoot=await dataDirectory(root);await initializeData(root,dataRoot);configureTemporaryDirectory(dataRoot);
    const config=await loadConfig(join(dataRoot,"config",CONFIG_FILENAME));
    if(!values.demo&&!providerConfigured(config.provider)) { console.log(CONFIG_GUIDANCE); }
    else {
    const {maybeStartWebUI}=await import("./webui-lifecycle.ts");
    const mods=new ModRegistry(join(root,"mods"),join(dataRoot,"config"));
    web=await maybeStartWebUI({root,dataRoot,config,mods,modelOverride:values.model,...(values.demo?{providerFactory:()=>new DemoProvider()}:{})});
    if(!web)throw new Error("Web UI disabled by webui = false; no listener started.");
    console.log(`Augment web UI: ${web.url}${values.demo?" (offline DemoProvider)":""}\nInitial owner password file: ${web.passwordFile}`);
    await new Promise<void>(resolve=>{const stop=()=>{process.off('SIGINT',stop);resolve();};process.once('SIGINT',stop);shutdown.input(stop);});
    }
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
  finally{try{await web?.drain();}finally{shutdown.close();}}
} else if(positionals[0]==="a2a-reconcile") {
  try {
    if(Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined))throw new Error("Reconciliation accepts only its documented positional arguments");
    const selected=await dataDirectory(root);const mods=new ModRegistry(join(root,"mods"),join(selected,"config"));if(!mods.available("a2a"))throw Error("A2A mod disabled; enable it and restart Augment.");await mods.extension("command",root,selected,{command:positionals[0],positionals:positionals.slice(1)});
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
} else if(positionals[0]==="serve"||positionals[0]==="backchatter") {
  try {
    if(values.prompt||values.model||values.session||values.cwd||values["avatar-stdio"]||values["require-command-skill"])throw new Error("A2A commands do not accept chat options");
    const selected=await dataDirectory(root);
    if(positionals[0]==="serve"&&(values.follow||values.recent||values.channel||values.peer))throw Error("serve does not accept viewer options");
    if(positionals[0]==="backchatter"&&values.demo)throw Error("backchatter does not invoke a provider, including demo");
    const mods=new ModRegistry(join(root,"mods"),join(selected,"config"));if(!mods.available("a2a"))throw Error("A2A mod disabled; enable it and restart Augment.");
    await mods.extension("command",root,selected,{command:positionals[0],...values});
  }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
} else if (positionals[0] === "voice" || positionals[0] === "avatar") {
  try { await launchAvatar(root, values.demo); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if (positionals[0] === "dream") {
  try {
    const selected=await dataDirectory(root); await initializeData(root,selected);
    const settings=await loadConfig(join(selected,"config",CONFIG_FILENAME));
    const available=new Tools({skills:new Skills(join(selected,"skills"),join(selected,"skills",".revisions")),cwd:join(selected,"workspace"),settings:settings.tools});
    if (!available.enabled("dream") || !available.enabled("remember")) throw new Error("Dreaming is disabled in settings.");
    const { runStandaloneDream } = await import("../mods/dream/runtime.ts"); await runStandaloneDream(root, positionals.slice(1).join(" ")||undefined);
  }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
} else if(positionals[0]==="mods") {
  try {
    if(Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined))throw new Error("augment mods does not accept chat options.");
    if(!stdin.isTTY||!stdout.isTTY)throw new Error("augment mods requires an interactive terminal. Edit [mods] in config/mods.toml for unattended use, then restart Augment.");
    const {modsCommand}=await import("./mods-command.ts");await modsCommand(root,await dataDirectory(root));
  }catch(error){console.error(error instanceof Error?error.message:"Could not read installed mods. Check mods/ and config/mods.toml.");process.exitCode=1;}
} else if(positionals[0]==="diagnostics") {
  try {
    if(Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined))throw new Error("augment diagnostics does not accept chat options.");
    const {diagnosticsCommand}=await import("../mods/diagnostics/report.ts");diagnosticsCommand(await dataDirectory(root),positionals.slice(1));
  }catch(error){console.error(error instanceof Error?error.message:"Could not read diagnostics logs.");process.exitCode=1;}
} else if(positionals[0]==="config") {
  try {
    if(Object.entries(values).some(([key,value])=>key!=="help"&&value!==false&&value!==undefined))throw new Error("augment config does not accept chat options.");
    if(!stdin.isTTY||!stdout.isTTY)throw new Error("augment config requires an interactive terminal.");
    const data=await dataDirectory(root);await initializeData(root,data);configureTemporaryDirectory(data);
    const {configCommand}=await import("./config-command.ts");await configCommand(root,data);
  }catch(error){console.error(error instanceof Error?error.message:"Configuration failed. Run augment config to retry.");process.exitCode=1;}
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
  const shutdown=gracefulChat(root);
  let reviewRoot:string|undefined;
  let activeProvider: Provider | undefined;
  let ownerGate:SessionGate|undefined, ownerLease:string|undefined, backgroundWorkLock:ServiceLock|undefined;
  try {
    const dataRoot = await dataDirectory(root);
    await initializeData(root, dataRoot);
    reviewRoot=dataRoot;
    configureTemporaryDirectory(dataRoot);
    const config = await loadConfig(join(dataRoot, "config", CONFIG_FILENAME));
    if (!values.demo && !providerConfigured(config.provider)) { console.log(CONFIG_GUIDANCE); }
    else {
    const backgroundTask=process.env.AUGMENT_BACKGROUND_TASK_ID;
    if(backgroundTask){if(!/^[0-9a-f-]{36}$/.test(backgroundTask))throw new Error('Invalid background task ID.');backgroundWorkLock=new ServiceLock(dataRoot,'background-work-lock.db');}
    ownerGate=new SessionGate(dataRoot);ownerLease=ownerGate.enterOwner(backgroundTask);
    const mods = new ModRegistry(join(root,"mods"),join(dataRoot,"config"));

    const harness = await loadHarness(join(root, "app", "prompts", "harness.md"));
    const compactionHarness = await loadHarness(join(root, "app", "prompts", "compaction.md"));
    const runtimeGuidance = {
      compacted: await loadGuidance(join(root, "app", "prompts", "runtime", "compacted.md")),
      exhausted: await loadGuidance(join(root, "app", "prompts", "runtime", "decision-limit.md")),
    };
    const reviewHarness=await loadHarness(join(root,"app/prompts/skill-review-harness.md"));
    const model = values.model ?? config.provider.model;
    const provider: Provider = values.demo ? new DemoProvider() : createProvider({ ...config.provider, model }, { harness, compactionHarness });
    activeProvider = provider;
    const interactive = !values.demo && !values.prompt && interactiveTerminal();
    const ui = values["avatar-stdio"] ? new AvatarUI() : new ConsoleUI(interactive, undefined, config.terminal?.accent);
    const skills = new Skills(join(dataRoot, "skills"), join(dataRoot, "skills", ".revisions"));
    const tools = new Tools({ skills, cwd: resolve(values.cwd ?? join(dataRoot,"workspace")), settings: config.tools,
      search: config.search,
      webRead: config.web_read,
      firstRun: !values.demo && config.onboarding?.first_run,
      requiredCommandSkill: values["require-command-skill"] ? "command-runner-use" : undefined, mods });
    tools.backupDisplay={notice:message=>ui.notice(message),docked:()=>ui.docked};
    tools.frontendTurnBoundary=true;
    await tools.lifecycle("launch");
    await renderAccess(dataRoot);
    const readyTrace=new DiagnosticTrace(await tools.diagnostics(),{providerId:randomUUID()}),providerKind=values.demo?"demo":config.provider.type==="openai-compatible"?"http":"codex";const readyStarted=performance.now();readyTrace.emit("provider_ready_started",{providerKind});
    try{await provider.ready?.();readyTrace.emit("provider_ready_completed",{providerKind,durationMs:performance.now()-readyStarted});}catch(error){readyTrace.emit("provider_ready_failed",{providerKind,durationMs:performance.now()-readyStarted,error:safeDiagnosticError(error)});throw error;}
    const personality = await loadPersonality(join(dataRoot, "identity"));
    const sessions = new Sessions(join(dataRoot, "app", "metrics"), await tools.sessionPersistence());
    const sessionLabel = values.session ?? (values.demo ? "demo" : "default");
    let { name: session, history } = await sessions.start(sessionLabel);
    tools.sessionId = session;
    const agent = new Agent({
      surface: backgroundTask ? 'background' : values['avatar-stdio'] ? 'Avatar' : interactive ? 'TUI' : 'CLI',
      provider,
      reviewFactory:values.demo?undefined:()=>createProvider({...config.provider,model},{harness,compactionHarness,dreamHarness:reviewHarness}),
      tools, history, personality, maxSteps: config.agent?.max_decisions,
      compactAt: config.context?.compact_at_characters,
      promptOverhead: Math.max(harness.length, compactionHarness.length),
      runtimeGuidance,
      refreshPersonality: async () => {if(ui instanceof ConsoleUI)ui.setName(await loadPersonalName(dataRoot));return loadPersonality(join(dataRoot, "identity"));},
      onEvent: event => ui.event(event),
    });
    if(ui instanceof ConsoleUI)ui.setName(await loadPersonalName(dataRoot));
    if (!values.demo && !values.prompt) ui.enableDock(model ?? "Codex default", () => agent.runs);
    if (!values.demo && !values.prompt) ui.banner(model ?? "Codex default", tools.specs().map(tool => tool.name),
      { cwd: tools.cwd, contextLimit: CONTEXT_LIMIT, compactAt: agent.context.compactAt, sessionLabel });
    if ((await tools.automaticSkills()).length && !shutdown.stopping) {
      ui.begin();
      try { const reply=(await agent.startOnboarding())!;ui.reply(reply, agent.runs.at(-1));tools.frontendDelivery(values["avatar-stdio"]?"avatar":"terminal","completed",reply.length); }
      catch (error) { tools.frontendDelivery(values["avatar-stdio"]?"avatar":"terminal","failed");ui.error(error); process.exitCode = 1; }
      finally { ui.stop(); await sessions.save(session, agent.history, agent.runs); }
    }
    async function ownerCommand(message:string):Promise<boolean>{
      if(ownerVersion(message,text=>ui.notice(text)))return true;
      if(await handlePermission(message,ui,dataRoot))return true;
      if(!/^\/onboarding(?:\s|$)/.test(message))return false;
      try {
        if(message==="/onboarding cancel"){agent.onboarding.cancel();ui.notice("Onboarding cancelled. Saved setup state unchanged.");}
        else if(message==="/onboarding confirm"){ui.notice(await agent.onboarding.confirm());if(ui instanceof ConsoleUI)ui.setName(await loadPersonalName(dataRoot));}
        else if(message==="/onboarding"){await agent.onboarding.start();await turn("Begin owner-requested personal onboarding; ask one focused question.");}
        else ui.notice("Use /onboarding, /onboarding confirm or /onboarding cancel.");
      }catch(error){ui.error(error);}
      return true;
    }
    let currentTurn: AbortController | undefined;
    async function turn(message: string): Promise<void> {
      if(shutdown.stopping)return;
      currentTurn = new AbortController();
      const signal=AbortSignal.any([currentTurn.signal,shutdown.signal]);
      ui.begin();
      try { const reply=await agent.run(message,undefined,signal);if(ui instanceof ConsoleUI)ui.setName(await loadPersonalName(dataRoot));ui.reply(reply, agent.runs.at(-1));tools.frontendDelivery(values["avatar-stdio"]?"avatar":"terminal","completed",reply.length); }
      catch (error) { tools.frontendDelivery(values["avatar-stdio"]?"avatar":"terminal","failed");if(error instanceof TurnInterrupted)ui.interrupted(error.message);else {ui.error(error);process.exitCode = 1;} }
      finally { currentTurn=undefined;ui.stop();try{await sessions.save(session, agent.history, agent.runs);}finally{tools.finishTurn();} }
    }
    async function runDream(id?: string): Promise<void> {
      if(shutdown.stopping)return;
      ui.begin();
      try {
        await sessions.save(session, agent.history, agent.runs);
        if (!tools.enabled("dream") || !tools.enabled("remember")) throw new Error("Dreaming is disabled in settings.");
        const {administrative}=await import('../mods/remember/identity.ts');const admin=await administrative(tools,id);if(admin!==undefined){ui.notice(admin);return;}
        const { dreamProvider }=await import("../mods/dream/runtime.ts");
        const { dreamMemory }=await import("../mods/dream/tools/dream/dream.ts");
        const dreamModel = await dreamProvider(root,dataRoot,model);
        try {
        const reports = await dreamMemory({tools,provider:dreamModel,id,guidance:await loadGuidance(join(root,"mods","dream","dream.md")),maxBatches:Number(tools.toolConfig("dream").max_batches),onProgress:id=>ui.notice(`Processing dream ${id}`),onReport:report=>ui.notice(report)});
        for (const report of reports.filter(report=>!report.startsWith("Dream "))) ui.notice(report);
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
        shutdown.input(()=>input.close());
        for await (const line of input) {
          if(shutdown.stopping)break;
          let message: string;
          try { message = avatarMessage(line); }
          catch (error) { ui.error(error); continue; }
          if (message === "/exit") break;
          if(await ownerCommand(message))continue;
          if (message === "/new") {
            await sessions.save(session, agent.history, agent.runs);
            await tools.lifecycle("new");
            const fresh = await sessions.start(sessionLabel);
            session = fresh.name; tools.sessionId = session;
            agent.resetConversation(fresh.history); ui.notice("New conversation.");
          } else await turn(message);
          (ui as AvatarUI).send("ready");
        }
      } finally { input.close(); await sessions.save(session, agent.history, agent.runs); }
    } else if (values.demo || values.prompt) {
      await turn(values.prompt ?? "Run the offline plumbing demo.");
    } else if (interactiveTerminal() && ui.docked) {
      const queue:string[]=[];
      let wake:(()=>void)|undefined,closing=false,suspended=false;
      const interrupt=()=>{if(currentTurn&&!currentTurn.signal.aborted){currentTurn.abort();ui.notice('Interrupt requested. Waiting for the active action to settle; completed actions are not undone.');}};
      const composer=new ConsoleComposer({change:(text,cursor)=>ui.updateInput(text,cursor),submit:text=>{interrupt();ui.acceptInput(text);queue.push(text);wake?.();},cancel:interrupt,exit:()=>{interrupt();closing=true;wake?.();},navigate:action=>{if(action==='latest')ui.dock?.scroll(-Infinity);else ui.pageHistory(action==='up'?1:-1);},notice:text=>ui.notice(text)});
      const input=(chunk:Buffer)=>composer.feed(chunk);
      const modes=()=>{stdin.setRawMode(true);stdout.write(composerModes);stdin.on('data',input);stdin.resume();};
      const release=()=>{stdin.off('data',input);stdin.pause();stdout.write(composerReset);stdin.setRawMode(false);};
      modes();
      const close=()=>{closing=true;currentTurn?.abort();wake?.();};
      process.on('SIGINT',close);stdin.on('end',close);
      const emergency=()=>{stdout.write(composerReset);if(stdin.isTTY)stdin.setRawMode(false);};process.once('exit',emergency);
      // Maintenance stops input without turning a graceful drain into owner cancellation.
      shutdown.input(()=>{closing=true;wake?.();});
      tools.privateInteraction=async work=>{
        suspended=true;release();ui.stop();if(ui.resizeHandler)stdout.off('resize',ui.resizeHandler);
        try{return await work(AbortSignal.any([shutdown.signal,...(currentTurn?[currentTurn.signal]:[])]));}
        finally{if(!shutdown.stopping&&!closing){modes();if(ui.resizeHandler)stdout.on('resize',ui.resizeHandler);ui.dock?.resize();ui.updateInput(composer.text,composer.cursor);}else stdin.setRawMode(false);suspended=false;}
      };
      try{
        while(!shutdown.stopping&&!closing){
          ui.readyForInput();ui.updateInput(composer.text,composer.cursor);
          if(!queue.length)await new Promise<void>(resolve=>{wake=resolve;});wake=undefined;
          if(closing||shutdown.stopping)break;
          const message=queue.shift()!;const command=message.trim();
          if(command==='/exit')break;
          if(await ownerCommand(command))continue;
          if(await handleSkin(command,ui as ConsoleUI,join(dataRoot,'config',CONFIG_FILENAME)))continue;
          if(command==='/help'){ui.help();continue;}
          if(command==='/usage'){ui.usage(agent.runs);continue;}
          if(command==='/status'){ui.status(model??'Codex default',tools.specs().map(tool=>tool.name),tools.cwd,CONTEXT_LIMIT,agent.context.compactAt);continue;}
          if(command==='/dream'||command.startsWith('/dream ')){await runDream(command.slice(7).trim()||undefined);continue;}
          if(command==='/new'){
            await sessions.save(session,agent.history,agent.runs);await tools.lifecycle('new');const fresh=await sessions.start(sessionLabel);session=fresh.name;tools.sessionId=session;agent.resetConversation(fresh.history);ui.newChat();continue;
          }
          await turn(message);
        }
      }finally{tools.privateInteraction=undefined;composer.close();process.off('SIGINT',close);stdin.off('end',close);process.off('exit',emergency);if(!suspended)release();ui.goodbye();await sessions.save(session,agent.history,agent.runs);}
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
      const dockInput = ui.docked ? new ConsoleInput(direction => ui.scrollHistory(direction), action => {
         if (action === "latest") ui.dock?.scroll(-Infinity);
         else ui.pageHistory(action === "up" ? 1 : -1);
       }) : undefined;
      if (dockInput) {
        Object.assign(dockInput, { isTTY: stdin.isTTY, setRawMode: (mode: boolean) => stdin.setRawMode(mode) });
        stdin.pipe(dockInput);
      }
      const editorInput = dockInput ?? stdin;
      terminal = createInterface({ input: editorInput, output: ui.docked ? editorOutput : stdout, terminal: ui.docked ? true : undefined });
      shutdown.input(()=>terminal.close());
      tools.privateInteraction=async work=>{
        terminal.pause(); stdin.pause();
        if(dockInput)stdin.unpipe(dockInput);
        ui.stop();
        if(ui.resizeHandler)stdout.off("resize",ui.resizeHandler);
        try{return await work(shutdown.signal);}
        finally{
          stdin.pause();
          if(shutdown.stopping){if(stdin.isTTY)stdin.setRawMode(false);}
          else{
            if(dockInput)stdin.pipe(dockInput);
            if(ui.resizeHandler)stdout.on("resize",ui.resizeHandler);
            ui.dock?.resize();
          }
        }
      };
      // Navigation is consumed before readline, including while it is paused for a turn.
      try {
        while (!shutdown.stopping) {
          let message: string;
          ui.readyForInput();
          try { message = (await terminal.question(ui.prompt(),{signal:shutdown.signal})).trim(); } catch { break; }
          ui.acceptInput(message);
          if (message === "/exit") break;
          if(/^\/(?:permission|onboarding|version)(?:\s|$)/.test(message)){
            terminal.pause();
            try{await ownerCommand(message);}finally{if(!shutdown.stopping)terminal.resume();}
            continue;
          }
          if (await handleSkin(message, ui as ConsoleUI, join(dataRoot, "config", CONFIG_FILENAME))) continue;
          if (message === "/dream" || message.startsWith("/dream ")) {
            terminal.pause();
            try { await runDream(message.startsWith("/dream ") ? message.slice(7).trim() : undefined); }
            finally { if(!shutdown.stopping)terminal.resume(); }
            continue;
          }
          if (message === "/help") { ui.help(); ui.notice("/dream  process daily experience; /dream <id>  reconsider a retained dream."); continue; }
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
              tools.sessionId = session;
              agent.resetConversation(fresh.history);
              ui.newChat();
            } catch (error) { ui.error(error); }
            continue;
          }
          if (message) {
            terminal.pause();
            try { await turn(message); } finally { if(!shutdown.stopping)terminal.resume(); }
          }
        }
      } finally {
        tools.privateInteraction=undefined;
        ui.goodbye(); terminal.close(); editorOutput.destroy();
        if (dockInput) { stdin.unpipe(dockInput); dockInput.destroy(); stdin.pause(); }
      }
    }
    }
  } catch (error) {
    if (values["avatar-stdio"]) new AvatarUI().error(error);
    else console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    if(reviewRoot){await (await import('./managed-process.ts')).closeManagedProcesses(reviewRoot);await closeReviews(reviewRoot);}
    await activeProvider?.close?.();
    if(ownerLease)ownerGate?.leaveOwner(ownerLease);
    ownerGate?.close();
    backgroundWorkLock?.close();
    shutdown.close();
  }
}
