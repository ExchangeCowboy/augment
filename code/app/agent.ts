import {reviewFailure as describeReviewFailure,type ReviewFailure} from './review-diagnostics.ts';
import type { CommunicationSurface, Entry, Event, Provider } from "./types.ts";
import { liveTurn, foregroundPriority, iteration, reviewDue, canReview, captureReview, scheduleReviews, receiptContext, acknowledgeReceipts, ownerSkills, observeSkills } from "./skill-learning.ts";
import { loadConfig, skillLearning } from "./config.ts";
import { join } from "node:path";
import { Onboarding } from "./onboarding.ts";
import { Tools } from "./tools.ts";
import { DEFAULT_MAX_DECISIONS } from "./config.ts";
import { WorkingContext } from "./context.ts";
import { meteredProvider, type RunUsage } from "./usage.ts";
import { safeDiagnosticError } from "./diagnostics.ts";
import { randomUUID } from "node:crypto";
import { checkTurn, TurnInterrupted } from './turn-interruption.ts';


export class Agent {
  reviewFactory?:()=>Provider;
  onboarding: Onboarding;
  provider: Provider;
  tools: Tools;
  history: Entry[];
  onEvent: (event: Event) => void;
  maxSteps: number;
  personality: string;
  exhaustedGuidance: string;
  refreshPersonality?: () => Promise<string>;
  context: WorkingContext;
  runs: RunUsage[] = [];
  private readonly surface: CommunicationSurface;
  constructor(options: { surface?:CommunicationSurface; reviewFactory?:()=>Provider; provider: Provider; tools: Tools; personality: string; refreshPersonality?: () => Promise<string>; history?: Entry[]; onEvent?: (event: Event) => void; maxSteps?: number; compactAt?: number; promptOverhead?: number; runtimeGuidance?: { compacted: string; exhausted: string } }) {
    this.surface=options.surface??'unknown';
    this.reviewFactory=options.reviewFactory;
    this.onboarding=new Onboarding(options.tools.root);
    this.provider = options.provider; this.tools = options.tools;
    this.history = options.history ?? []; this.onEvent = options.onEvent ?? (() => {});
    this.tools.processEvent=event=>this.onEvent(event);
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_DECISIONS;
    if (!Number.isSafeInteger(this.maxSteps) || this.maxSteps < 1) throw new Error("maxSteps must be a positive safe integer.");
    this.personality = options.personality;
    this.refreshPersonality = options.refreshPersonality;
    this.context = new WorkingContext(options.compactAt, options.promptOverhead, options.runtimeGuidance?.compacted);
    this.exhaustedGuidance = options.runtimeGuidance?.exhausted ?? "";
    this.tools.reviewCapture=async history=>{try{if(this.reviewFactory&&skillLearning((await loadConfig(join(this.tools.root,"config/augment.toml"))).skill_learning).background)captureReview(this.tools,history);}catch(error){this.reviewFailure(describeReviewFailure(error,this.tools.sessionId,'capture'));}};
    if(this.reviewFactory)this.scheduleReview();
  }
  private reviewFailure(failure:ReviewFailure):void {this.onEvent({type:'skill_change',failure:true,session:failure.session,text:failure.message});}
  private scheduleReview(immediate=false):void {
    if(!this.reviewFactory)return;
    scheduleReviews({tools:this.tools,session:this.tools.sessionId,history:[],factory:this.reviewFactory,notice:r=>{if(this.tools.sessionId===r.session)this.onEvent({type:'skill_change',receipt:r,text:`${r.action} skill: ${r.name}. ${r.summary}`});},failure:failure=>this.reviewFailure(failure)},immediate);
  }
  resetConversation(history: Entry[] = []): void {
    this.onboarding.cancel();
    this.history = history;
    this.runs = [];
    this.context.reset();
    this.tools.beginTurn();
  }
  private pinnedContext(): Entry[] {
    const pinned: Entry[] = [];
    const user = this.history.findLast(entry => entry.role === "user");
    if (user) pinned.push(user);
    const remaining = new Map(this.tools.loaded);
    for (let i = this.history.length - 1; i >= 0 && remaining.size; i--) {
      const entry = this.history[i];
      if (entry.role !== "tool") continue;
      try {
        const result = JSON.parse(entry.content);
        if (result.name === "load-skill" && result.ok && remaining.get(result.data?.name) === result.data?.hash) {
          pinned.push(entry); remaining.delete(result.data.name);
        }
      } catch { /* Non-JSON historical evidence is summarized as text. */ }
    }
    return pinned;
  }
  private signal?: AbortSignal;
  private running=false;
  private partial='';
  async run(message: string, admitted?: Entry, signal?:AbortSignal): Promise<string> {
    if(admitted&&(admitted.role!=='user'||admitted.content!==message))throw Error('Durably admitted owner input does not match the requested turn.');
    if(this.running)throw Error('A turn is already running; wait for its safe completion boundary.');
    this.running=true;this.signal=signal;this.tools.turnSignal=signal;this.tools.turnActive=true;this.partial='';
    try { return await this.measureRun(async provider => {
      this.tools.beginTurn();
      this.history.push(admitted??{ role: "user", content: message });
      await this.tools.record(this.history);
      if(this.history.at(-1)?.role==='user')this.tools.currentOwnerMessage=this.history.at(-1)?.memoryId;
      for(const name of await this.tools.automaticSkills()){checkTurn(signal);await this.deliverSkill(name);}
      return this.decide(provider);
    }); } catch(error) {
      if(signal?.aborted){
        this.history.push({role:'assistant',content:JSON.stringify({interrupted:true,note:'Owner interrupted this turn. Completed actions are not undone. Retain the original goal and completed results; interpret the next owner message as additive, corrective or replacement according to its meaning. Do not blindly replay earlier actions.',...(this.partial?{incomplete_unverified_preview:this.partial}:{})})});
        await this.tools.record(this.history,true);
        throw new TurnInterrupted();
      }
      throw error;
    } finally {this.running=false;this.signal=undefined;this.tools.turnSignal=undefined;if(!this.tools.frontendTurnBoundary)this.tools.finishTurn();}
  }
  async startOnboarding(): Promise<string | undefined> {
    const skills=await this.tools.automaticSkills();if(!skills.length)return undefined;
    return this.measureRun(async provider => {
      this.tools.beginTurn();
      for(const name of skills)await this.deliverSkill(name);
      return this.decide(provider);
    });
  }
  private async measureRun(work: (provider: Provider) => Promise<string>): Promise<string> {
    this.tools.afterDelivery=undefined;
    const started = performance.now();
    const trace=await this.tools.startDiagnosticTurn(randomUUID());
    const leave=liveTurn(this.tools.root);
    await foregroundPriority(this.tools.root);
    trace.emit("turn_started",{historyEntries:this.history.length});
    const run: RunUsage = { startedAt: new Date().toISOString(), elapsedMs: 0, failed: true, calls: [] };
    this.runs.push(run);
    try {
      const reply = await work(meteredProvider(this.provider, run,()=>this.tools.diagnosticTrace));
      checkTurn(this.signal);
      await this.tools.record(this.history,true);
      checkTurn(this.signal);
      run.failed = false;
      if(canReview(this.tools)&&this.reviewFactory){
        const due=reviewDue(this.tools);
        this.tools.afterDelivery=success=>{this.tools.afterDelivery=undefined;this.scheduleReview(success&&due);};
      }
      trace.emit("turn_completed",{durationMs:performance.now()-started,historyEntries:this.history.length,replyCharacters:reply.length});
      return reply;
    } catch(error){trace.emit("turn_failed",{durationMs:performance.now()-started,historyEntries:this.history.length,error:safeDiagnosticError(error)});throw error;}
    finally { try{run.elapsedMs = performance.now() - started; await this.tools.record(this.history,true);}finally{leave();if(this.reviewFactory)this.scheduleReview();} }
  }
  private async deliverSkill(name: string): Promise<void> {
    this.history.push({ role: "assistant", content: JSON.stringify({ kind: "tool", tool: "load-skill", arguments: { name } }) });
    this.onEvent({ type: "tool_requested", name: "load-skill", skillName: name });
    const result = await this.tools.execute("load-skill", { name });
    this.history.push({ role: "tool", content: JSON.stringify({ name: "load-skill", ...result }) });
    this.onEvent({ type: "tool_result", name: "load-skill", skillName: name, result });
    if (!result.ok) throw new Error(result.error);
  }
  private async decide(provider: Provider): Promise<string> {
    const signal=this.signal;
    const cancellable:Provider={next:async input=>{checkTurn(signal);const images=input.history.some(e=>e.images?.length)?await (await import("./webui/media.ts")).providerImages(this.tools.root,this.tools.sessionId,input.history):undefined;const action=await provider.next({...input,signal,...(images?{images}:{})});checkTurn(signal);return action;}};
    for (let step = 0; step <= this.maxSteps; step++) {
      checkTurn(signal);
      const decisionStarted=performance.now(),trace=this.tools.diagnosticTrace.child({decisionId:randomUUID()});this.tools.setDiagnosticTrace(trace);trace.emit("decision_started",{decision:step+1});
      try {
      const exhausted = step === this.maxSteps;
      if (this.refreshPersonality) this.personality = await this.refreshPersonality();
      const settings=skillLearning((await loadConfig(join(this.tools.root,"config/augment.toml"))).skill_learning);
      const catalog = await this.tools.skills.catalog();
      const specs = exhausted ? [] : this.tools.specs().filter(tool=>!this.onboarding.active||!["update-soul","update-user"].includes(tool.name));
      let writable = false;
      try { this.tools.checkAccess(this.tools.skills.root, true); writable = true; } catch { /* Skill learning never broadens owner access. */ }
      const skillGuidance = this.tools.skills.guidance({
        reader: specs.some(tool => tool.name === "load-skill"),
        writer: specs.some(tool => ["edit-file", "run-command"].includes(tool.name)),
        automatic:settings.foreground, writable, management: catalog.some(skill => skill.name === "skill-management"),
      });
      const shell = process.platform === "win32" ? "Windows PowerShell" : "/bin/sh";
      const instructions = `${await this.onboarding.guidance()}\n${this.personality}\nCommunication surface: ${this.surface}\nSurface does not grant authority or access.\nHost OS: ${process.platform}\nCommand shell: ${shell}\nNode executable: ${process.execPath}\nNode version: ${process.version}\nWorking directory: ${this.tools.cwd}\nTurn decision budget: ${this.maxSteps}\nAvailable skills (names and descriptions only):\n${JSON.stringify(catalog)}\nInvalid owner skills (excluded from catalog; files unchanged; use ordinary permitted tools to inspect/fix, then reload):\n${JSON.stringify(this.tools.skills.diagnostics)}\n${skillGuidance}\nTurn decision budget exhausted: ${exhausted}` + (exhausted && this.exhaustedGuidance ? `\n\n${this.exhaustedGuidance}` : "");
      const receipt=receiptContext(this.tools.root,this.tools.sessionId);
      const inbound = await this.tools.inboundSnapshot();
      // Pin disposable peer evidence outside the transcript: it is neither personality
      // nor owner authorization, and must never be compacted into lasting memory.
      const pinned = this.pinnedContext();
      if(receipt)pinned.push(receipt);
      if (inbound) pinned.push(inbound);
      pinned.push(...await this.tools.beforeTurnSnapshots(this.history.findLast(entry => entry.role === "user")?.content ?? "",this.history));
      const history = await this.context.prepare(cancellable, { instructions, history: this.history, tools: specs }, pinned,
        (phase, before, after, detail) => {this.onEvent({ type: "context_compaction", phase, before, after, detail });trace.emit(phase==="started"?"compaction_started":phase==="retrying"?"compaction_retrying":"compaction_completed",{phase,beforeCharacters:before,afterCharacters:after??null,...(detail?{reason:"validation"}:{})});});
      // Keep only the size of the last prepared decision, never its contents.
      const run = this.surface === 'WebUI' && this.runs.at(-1);
      if (run) run.window = { characters: this.context.preparedCharacters, compactAt: this.context.compactAt };
      if(trace.recorder)trace.emit("context_assembled",{instructionsCharacters:instructions.length,historyEntries:history.length,historyCharacters:JSON.stringify(history).length,toolCount:specs.length,pinnedEntries:pinned.length,contextCharacters:instructions.length+JSON.stringify(history).length+JSON.stringify(specs).length+this.context.overhead});
      iteration(this.tools);
      const action = await cancellable.next({ instructions, history, tools: specs,
        // Unresolved memory guards must not leak an answer that will be withheld.
        onReplyPreview: text => {if(!signal?.aborted){this.partial=text;this.onEvent({ type: "reply_preview", text });}},
      });
      acknowledgeReceipts(this.tools.root,receipt);
      if (action.kind === "reply") {
        const message=this.onboarding.capture(action.message);
        this.history.push({ role: "assistant", content: message,...(action.images?.length?{images:action.images}:{}),...(action.files?.length?{files:action.files}:{}) });
        trace.emit("decision_completed",{decision:step+1,durationMs:performance.now()-decisionStarted,actionKind:"reply"});
        return message;
      }
      if (exhausted) {trace.emit("decision_failed",{decision:step+1,durationMs:performance.now()-decisionStarted,error:safeDiagnosticError(new Error("Decision limit exhausted."))});break;}
      this.history.push({ role: "assistant", content: JSON.stringify(action) });
      await this.tools.record(this.history);
      const skillName = action.tool === "load-skill" && typeof action.arguments.name === "string"
        ? action.arguments.name : undefined;
      const goal = action.tool === "run-command" && typeof action.arguments.goal === "string"
        ? action.arguments.goal : undefined;
      this.onEvent({ type: "tool_requested", name: action.tool, skillName, goal });
      const setupIdentityWrite=this.onboarding.active&&(["update-soul","update-user","update_soul","update_user"].includes(action.tool)||(action.tool==="clock"&&action.arguments.action==="save_user_timezone"));
      let beforeSkills:Map<string,string>|undefined;
      if(['edit-file','run-command'].includes(action.tool))try{beforeSkills=ownerSkills(this.tools);}catch{/* No read scope: no observation. */}
      const result = setupIdentityWrite?{ok:false,error:"Onboarding identity writes require the reviewed proposal and explicit owner /onboarding confirm; nothing saved."}:await this.tools.execute(action.tool, action.arguments);
      if(result.ok&&beforeSkills)try{const changes=await observeSkills(this.tools,beforeSkills,this.tools.sessionId);for(const r of changes)this.onEvent({type:'skill_change',receipt:r,text:`${r.action} skill: ${r.name}. ${r.summary}`});}catch{/* Never turn an unverified file claim into a receipt. */}
      this.history.push({ role: "tool", content: JSON.stringify({ name: action.tool, ...result }) });
      await this.tools.record(this.history);
      this.onEvent({ type: "tool_result", name: action.tool, skillName, goal, result });
      checkTurn(signal);
      trace.emit("decision_completed",{decision:step+1,durationMs:performance.now()-decisionStarted,actionKind:"tool"});
      }catch(error){trace.emit("decision_failed",{decision:step+1,durationMs:performance.now()-decisionStarted,error:safeDiagnosticError(error)});throw error;}
    }
    const stopped = "Stopped at the turn decision limit: the final response requested a tool instead of a reply. No further tool was executed. Some actions may have completed; inspect tool results before retrying.";
    this.history.push({ role: "assistant", content: stopped });
    throw new Error(stopped);
  }
}
