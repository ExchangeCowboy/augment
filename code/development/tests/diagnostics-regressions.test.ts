import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {diagnosticsCommand} from "../../mods/diagnostics/report.ts";

test("report keeps interrupted run visible after a healthy restart and uses unsampled work",async()=>{
 const root=await mkdtemp(join(tmpdir(),"diagnostics-report-")),runs=join(root,"diagnostics/runs");await mkdir(runs,{recursive:true});
 const old="11111111-1111-4111-8111-111111111111",fresh="22222222-2222-4222-8222-222222222222";
 const rows=[{type:"process_started",runId:old,at:"2026-01-01T00:00:00Z"},{type:"turn_started",runId:old,turnId:"turn"},{type:"provider_call_started",runId:old,turnId:"turn",providerId:"call"},{type:"process_interrupted",runId:old,status:"interrupted"}];
 await writeFile(join(runs,`run-old-${old}.000.jsonl`),rows.map(x=>JSON.stringify(x)).join("\n")+"\n");
 await new Promise(r=>setTimeout(r,20));await writeFile(join(runs,`run-new-${fresh}.000.jsonl`),JSON.stringify({type:"process_started",runId:fresh})+"\n");
 const output:string[]=[],log=console.log;console.log=(...v)=>output.push(v.join(" "));try{diagnosticsCommand(root,["report"]);}finally{console.log=log;}
 assert.match(output.join("\n"),new RegExp(old));assert.match(output.join("\n"),/Current step: provider_call_started/);assert.match(output.join("\n"),/interrupted/);
});
