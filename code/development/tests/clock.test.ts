import {RememberStore} from "../../mods/remember/store.ts";
import {DatabaseSync} from "node:sqlite";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, rm, mkdir, cp, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { initializeData } from "../../app/paths.ts";
import { Tools } from "../../app/tools.ts";
import { Skills } from "../../app/skills.ts";
import { preserveInstallation } from "../../app/installation-state.ts";
import { TOOL_NAMES, parseConfig } from "../../app/config.ts";
import { runSetup } from "../../app/setup.ts";
import { createHash } from "node:crypto";

test("installation retires the old onboarding guide while preserving owner content inert",async()=>{
  const root=await mkdtemp(join(tmpdir(),"augment-clock-upgrade-"));
  try {
    for(const edited of [false,true]) {
      const installed=join(root,`installed-${edited}`),stage=join(root,`stage-${edited}`);
      for(const base of [installed,stage]) await mkdir(join(base,"skills","personal-onboarding"),{recursive:true});
      await mkdir(join(installed,"identity"));
      const old="old stock onboarding",owner=old+(edited?" owner changes":"");
      await writeFile(join(installed,"skills","personal-onboarding","SKILL.md"),owner);
      await writeFile(join(stage,"skills","personal-onboarding","SKILL.md"),"new ZIP-aware onboarding");
      await writeFile(join(stage,"skills","personal-onboarding","previous-default.sha256"),createHash("sha256").update(old).digest("hex")+"\n");
      await preserveInstallation(installed,stage);
      assert.equal(await readFile(join(stage,"skills","personal-onboarding","SKILL.pre-mod.md"),"utf8"),edited?owner:"new ZIP-aware onboarding");
    }
  } finally { await rm(root,{recursive:true,force:true}); }
});

test("onboarding guide completeness contract (not proof of working onboarding)",async()=>{
  const skill=await readFile("app/prompts/onboarding.md","utf8");
  for(const contract of [/ZIP code/,/resolve_zip/,/user_timezone/,/confirmed.*true/,/leading zeros/,/disabled/])assert.match(skill,contract);
});

test("clock replaces an embedded block without altering unrelated UTF-8 or CRLF suffix bytes",()=>fixture(async(root,tools)=>{
  const file=join(root,"identity","augment.md");
  const prefix="\uFEFF# Identity\r\n  unchanged café\r\n", suffix="\r\n## Owner instructions\r\nno final newline";
  await writeFile(file,prefix+"<!-- augment:clock:start -->\r\nold reading\r\n<!-- augment:clock:end -->"+suffix);
  for(let i=0;i<2;i++) {
    assert.equal((await tools.execute("clock",{})).ok,true);
    const text=await readFile(file,"utf8"); assert.ok(text.startsWith(prefix)); assert.ok(text.endsWith(suffix));
    assert.equal(text.split("<!-- augment:clock:start -->").length,2);
  }
}));

test("setup preserves clock options and never resets completed onboarding to collect missing ZIP",()=>fixture(async(root,tools)=>{
  const file=join(root,"config","augment.toml");
  await writeFile(file,'[provider]\ntype="codex"\n[onboarding]\nfirst_run=false\n');
  const before=await readFile(join(root,"config","clock.toml"),"utf8");
  await runSetup(file,async question=>question.startsWith("Save")?"yes":"",()=>{});
  assert.equal(await readFile(join(root,"config","clock.toml"),"utf8"),before);
  assert.equal((await import("../../app/config.ts")).parseConfig((await import("smol-toml")).parse(await readFile(file,"utf8"))).onboarding?.first_run,false);
  assert.equal(tools.onboardingPending,false);
},'# owner clock\nenabled = true\nrefresh_on_new = false\n'));

test("legacy switches discover clock from metadata without central registration",()=>{
  assert.ok(TOOL_NAMES.includes("clock" as never));
  assert.equal(parseConfig({tools:{clock:false}}).tools.clock,false);
});

async function fixture(run:(root:string,tools:Tools)=>Promise<void>, settings="enabled = true\nrefresh_on_new = true\n") {
  const root=await mkdtemp(join(tmpdir(),"augment-clock-"));
  try {
    await initializeData(resolve("."),root);
    await writeFile(join(root,"config","clock.toml"),settings);
    await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nclock=true\n');
    const active=new Tools({skills:new Skills(join(root,'skills'),join(root,'skills','.revisions')),cwd:root});
    if(active.enabled('clock'))assert.equal((await active.execute('load-skill',{name:'clock-use'})).ok,true);
    await run(root,active);
  } finally { await rm(root,{recursive:true,force:true}); }
}

test("clock samples detected machine-local date and zone, replacing only its single identity block",()=>fixture(async(root,tools)=>{
  assert.ok(tools.specs().some(t=>t.name==="clock"),"clock must be discovered from its manifest");
  const file=join(root,"identity","augment.md"), original="\uFEFF# Owner\r\nkeep café  \r\nNO FINAL NEWLINE";
  await writeFile(file,original);
  for(let i=0;i<2;i++) {
    const result=await tools.execute("clock",{}); assert.equal(result.ok,true,JSON.stringify(result));
    const data=result.data as any;
    assert.equal(data.machine.timezone,Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.ok(Math.abs(Date.now()-data.sampled_epoch_ms)<5000);
    assert.match(data.machine.local,/\d{4}-\d{2}-\d{2}.*\d{2}:\d{2}:\d{2}/);
    const text=await readFile(file,"utf8");
    assert.ok(text.startsWith(original));
    assert.equal(text.split("<!-- augment:clock:start -->").length,2);
    assert.match(text,/Sampled time.*not a ticking clock/);
  }
}));

test("clock refresh lifecycle honors new-chat setting and disabled tools without import",async()=>{
  for(const enabled of [true,false]) for(const refresh of [true,false]) await fixture(async(root,tools)=>{
    const file=join(root,"identity","augment.md");
    const before=await readFile(file,"utf8");
    assert.equal(typeof (tools as any).lifecycle,"function","launch and /new need a generic mod lifecycle");
    tools.beginTurn();await tools.lifecycle("launch");assert.equal(tools.loaded.size,0,"internal clock sampling must not fabricate a model guide load");
    const launched=await readFile(file,"utf8");
    assert.equal(launched!==before,enabled);
    await writeFile(file,before);
    await tools.lifecycle("new");
    assert.equal((await readFile(file,"utf8"))!==before,enabled&&refresh);
    if(!enabled) assert.equal((await tools.execute("clock",{})).ok,false);
  },`enabled = ${enabled}\nrefresh_on_new = ${refresh}\n`);
  await fixture(async(root)=>{
    const toolRoot=join(root,"plugins"); await mkdir(join(toolRoot,"clock"),{recursive:true});
    await cp("mods/clock/tools/clock/tool.json",join(toolRoot,"clock","tool.json"));
    await writeFile(join(toolRoot,"clock","clock.ts"),'throw new Error("DISABLED MODULE IMPORTED");');
    const tools=new Tools({skills:new Skills(join(root,"skills"),join(root,"skills",".revisions")),cwd:root,toolRoot});
    assert.equal((await tools.execute("clock",{})).ok,false);
  },"enabled = false\nrefresh_on_new = true\n");
});

test("ZIP lookup stays offline, preserves leading zeros and requires confirmation, including unresolved/ambiguous choices",()=>fixture(async(root,tools)=>{
  const lookup=await tools.execute("clock",{action:"resolve_zip",zip:"01001"});
  assert.equal(lookup.ok,true,JSON.stringify(lookup));
  assert.deepEqual((lookup.data as any).candidates,["America/New_York"]);
  assert.equal((lookup.data as any).zip,"01001");
  assert.equal((lookup.data as any).requires_confirmation,true);
  for(const zip of [1001,"1001","ABCDE","01001-1234"]) assert.equal((await tools.execute("clock",{action:"resolve_zip",zip})).ok,false);
  const unknown=await tools.execute("clock",{action:"resolve_zip",zip:"00000"});
  assert.equal(unknown.ok,true); assert.deepEqual((unknown.data as any).candidates,[]);
  assert.equal((unknown.data as any).requires_confirmation,true);
  assert.equal((await tools.execute("clock",{action:"save_user_timezone",zip:"01001",timezone:"America/New_York"})).ok,false);
  const file=join(root,"identity","user.md"), original="# User\nUnrelated owner notes.";
  await writeFile(file,original);
  // An explicit owner-confirmed zone can override a stale/ambiguous ZIP proposal.
  for(const timezone of ["America/Chicago","America/New_York"]) {
    const save=await tools.execute("clock",{action:"save_user_timezone",zip:"01001",timezone,confirmed:true});
    assert.equal(save.ok,true,JSON.stringify(save));
  }
  const user=await readFile(file,"utf8"); assert.ok(user.startsWith(original));
  assert.equal(user,original); const zone=parseConfig((await import("smol-toml")).parse(await readFile(join(root,"config/augment.toml"),"utf8"))).user_timezone; assert.equal(zone?.zip,"01001"); assert.equal(zone?.timezone,"America/New_York");
  assert.equal((await tools.execute("clock",{action:"save_user_timezone",zip:"01001",timezone:"UTC-06:00",confirmed:true})).ok,false);
  const sample=await tools.execute("clock",{}); assert.equal((sample.data as any).user.timezone,"America/New_York");
  assert.match(await readFile(join(root,"identity","augment.md"),"utf8"),/User local time/);
}));

test("clock renders different user/machine zones at the same instant with DST-aware IANA rules",()=>fixture(async(_root,tools)=>{
  assert.ok(tools.specs().some(t=>t.name==="clock"),"clock feature missing");
  const { sampleTime }=await import("../../mods/clock/tools/clock/clock.ts");
  for(const [date,ny,az] of [["2026-01-15T12:00:00Z","07:00:00","05:00:00"],["2026-07-15T12:00:00Z","08:00:00","05:00:00"]]) {
    const sample=sampleTime(new Date(date),"America/New_York","America/Phoenix");
    assert.match(sample.machine.local,new RegExp(ny)); assert.match(sample.user!.local,new RegExp(az));
    assert.equal(sample.machine.timezone,"America/New_York");
  }
}));

test("clock settings and confirmed user profile survive discovery, setup initialization and install preservation",()=>fixture(async(root,tools)=>{
  assert.equal((await tools.execute("clock",{action:"save_user_timezone",zip:"01001",timezone:"America/New_York",confirmed:true})).ok,true);
  const config=await readFile(join(root,"config","clock.toml"),"utf8"), user=await readFile(join(root,"identity","user.md"),"utf8");
  await initializeData(resolve("."),root);
  const stage=join(root,"stage"); await mkdir(stage);
  await preserveInstallation(root,stage);
  assert.equal(await readFile(join(stage,"config","clock.toml"),"utf8"),config);
  assert.equal(await readFile(join(stage,"identity","user.md"),"utf8"),user);
  assert.equal(tools.onboardingPending,false,"missing ZIP must not restart completed onboarding");
}));

for (const avatar of [false, true]) test(`failed /new clock refresh preserves the existing session in ${avatar ? "avatar" : "console"}`,()=>fixture(async(root)=>{
  // Substitute only the provider factory: exercise the real CLI, sessions, clock,
  // memory capture and harmless DemoProvider turns, including the console loop.
  await writeFile(join(root,"config/load-skill.toml"),"enabled=false\n"); // This CLI preservation case explicitly exercises plain chat without the reader.
  const preload=join(root,"offline-provider.mjs");
  await writeFile(preload,`import { registerHooks } from 'node:module';
registerHooks({load(url, context, nextLoad) {
  if (url === ${JSON.stringify(new URL("../../app/providers/index.ts",import.meta.url).href)}) return {
    format: 'module', shortCircuit: true,
    source: ${JSON.stringify(`import { DemoProvider } from '${new URL("../../app/providers/demo.ts",import.meta.url).href}'; export function createProvider() { return new DemoProvider(); }`)}
  };
  return nextLoad(url, context);
}});`);
  await writeFile(join(root,"config","augment.toml"),'webui=false\n[provider]\ntype="codex"\n[onboarding]\nfirst_run=false\n');
  const child=spawn(process.execPath,["--import",preload,"app/cli.ts",...(avatar?["--avatar-stdio"]:[])],{
    env:{...process.env,AUGMENT_DATA_DIR:root},stdio:["pipe","pipe","pipe"]
  });
  let output="",errors="";
  child.stdout.on("data",b=>output+=b); child.stderr.on("data",b=>errors+=b);
  const closed=new Promise<number|null>((res,rej)=>{child.on("close",res);child.on("error",rej);});
  async function waitFor(predicate:()=>boolean) {
    const deadline=Date.now()+10000;
    while(!predicate()) {
      assert.ok(Date.now()<deadline,"CLI timeout: "+output+errors);
      await new Promise(res=>setTimeout(res,20));
    }
  }
  const ready=()=>avatar?(output.match(/"type":"ready"/g)?.length??0):(output.match(/YOU ›/g)?.length??0);
  const send=(text:string)=>child.stdin.write(avatar?JSON.stringify({text})+"\n":text+"\n");
  try {
    await waitFor(()=>ready()===1);
    send("REVIEW_PRE_NEW_HISTORY");
    await waitFor(()=>ready()===2);
    const directory=join(root,"memory","history");
    const transcripts=async()=>{const db=new DatabaseSync(join(root,"memory/mainmemory.db"),{readOnly:true});try{return db.prepare("SELECT id FROM sessions ORDER BY id").all().map(v=>String(v.id));}finally{db.close();}};
    const before=await transcripts(); assert.equal(before.length,1);
    const original=JSON.stringify(await new RememberStore(root).load(before[0]));
    assert.match(original,/REVIEW_PRE_NEW_HISTORY/);
    assert.match(original,/Offline demo: skill reader is disabled/);
    const identityFile=join(root,"identity","augment.md");
    const broken=(await readFile(identityFile,"utf8")).replace("<!-- augment:clock:end -->","");
    await writeFile(identityFile,broken);
    send("/new");
    await waitFor(()=>/incomplete|markers/i.test(output+errors));
    if(!avatar) {
      await waitFor(()=>ready()===3);
      send("REVIEW_AFTER_FAILED_NEW");
      await waitFor(()=>ready()===4);
      send("/exit");
    }
    assert.equal(await closed,avatar?1:0,output+errors);
    assert.match(output+errors,/incomplete|markers/i,"marker failure must be visible");
    assert.doesNotMatch(output,/New conversation\./,"must not announce success");
    assert.equal(await readFile(identityFile,"utf8"),broken,"failed refresh must preserve identity bytes");
    const after=await transcripts();
    assert.deepEqual(after,before,"failed /new must not allocate a transcript or relabel old history");
    const history=JSON.stringify(await new RememberStore(root).load(before[0]));
    assert.match(history,/REVIEW_PRE_NEW_HISTORY/);
    if(avatar) assert.equal(history,original,"fatal avatar exit must save under the existing session");
    else assert.match(history,/REVIEW_AFTER_FAILED_NEW/,"console continuation must stay in the existing session");
  } finally {
    child.stdin.destroy(); child.kill(); await closed;
  }
}));

async function cli(root:string, avatar:boolean) {
  await writeFile(join(root,"config","augment.toml"),'webui=false\n[provider]\ntype="openai-compatible"\nmodel="offline"\nbase_url="http://127.0.0.1:1/v1"\n[onboarding]\nfirst_run=false\n');
  const child=spawn(process.execPath,["app/cli.ts",...(avatar?["--avatar-stdio"]:[])],{env:{...process.env,AUGMENT_DATA_DIR:root},stdio:["pipe","pipe","pipe"]});
  let output="",errors=""; child.stderr.on("data",b=>errors+=b);
  let sent=false, launchIdentity="";
  child.stdout.on("data",b=>{
    output+=b;
    if(!sent&&(avatar?output.includes('"type":"ready"'):output.includes('YOU ›'))) {
      sent=true;
      void (async()=>{ launchIdentity=await readFile(join(root,"identity","augment.md"),"utf8"); await writeFile(join(root,"identity","augment.md"),"# Reset marker\n"); child.stdin.write(avatar?' {"text":"/new"}\n':'/new\n'); })();
    } else if(sent&&(avatar?(output.match(/"type":"ready"/g)?.length??0)>=2:(output.match(/YOU ›/g)?.length??0)>=2)) {
      child.stdin.end(avatar?' {"text":"/exit"}\n':'/exit\n');
    }
  });
  let deadline:NodeJS.Timeout|undefined;
  let code:number|null;
  try{code=await new Promise<number|null>((res,rej)=>{child.once("exit",res);child.once("error",rej);deadline=setTimeout(()=>{child.kill();rej(new Error("CLI clock timeout: "+output+errors));},15000);deadline.unref();});}
  finally{clearTimeout(deadline);}
  assert.equal(code,0,output+errors); assert.equal(sent,true,output+errors);
  assert.match(launchIdentity,/<!-- augment:clock:start -->/,"startup must sample before presenting a prompt");
}

test("actual CLI and avatar startup plus /new refresh without inference",async()=>{
  for(const avatar of [false,true]) for(const refresh of [false,true]) await fixture(async(root)=>{
    await cli(root,avatar);
    const identity=await readFile(join(root,"identity","augment.md"),"utf8");
    assert.equal(identity.includes("<!-- augment:clock:start -->"),refresh,identity);
  },`enabled = true\nrefresh_on_new = ${refresh}\n`);
});
