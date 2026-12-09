import { spawn } from "node:child_process";
import {privateInput,redactPrivate,type PrivateProcessInput} from './process-input.ts';

export type ProcessResult = {
  stdout: string; stderr: string; exitCode: number | null;
  signal: string | null; timedOut: boolean; truncated: boolean;
  interrupted?:boolean;
  credentialChanged?:boolean;
  private_input?:{lines_submitted:number;lines_planned:number};
  output?: { limit: number; stdout: { total: number; omitted: number }; stderr: { total: number; omitted: number } };
};

/** Launch an executable without constructing a shell command string. */
export function runProcess(executable: string, args: string[], options: {
  cwd: string; input?: string; timeoutMs?: number; outputLimit?: number;
  env?: NodeJS.ProcessEnv;
  signal?:AbortSignal;
  privateInput?:PrivateProcessInput[];
  inputValid?:()=>boolean;
  onStart?:(pid:number)=>void;
  onOutput?:(stream:'stdout'|'stderr',text:string)=>void;
}): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    if(options.signal?.aborted){reject(Error('Interrupted before process launch; no action executed.'));return;}
    const child = spawn(executable, args, {
      cwd: options.cwd, env: options.env ?? process.env,
      windowsHide: true, shell: false, stdio: "pipe", detached:process.platform!=="win32",
    });
    child.once('spawn',()=>{if(child.pid)options.onStart?.(child.pid);});
    let stdout = "", stderr = "", timedOut = false, truncated = false;
    let settled=false,interrupted=false,credentialChanged=false,inputController:ReturnType<typeof privateInput>|undefined;
    const kill=()=>{if(process.platform!=="win32"&&child.pid){try{process.kill(-child.pid,"SIGKILL");}catch{}}else child.kill();};
    const abort=()=>{interrupted=true;inputController?.stop();kill();};
    const revisionWatch=options.inputValid?setInterval(()=>{if(!options.inputValid!()){credentialChanged=true;inputController?.stop();kill();}},50):undefined;
    options.signal?.addEventListener('abort',abort,{once:true});
    let stdoutTotal = 0, stderrTotal = 0;
    const limit = options.outputLimit ?? 16_000;
    const collect = (current: string, chunk: string) => {
      const next = current + chunk;
      if (next.length > limit) truncated = true;
      return next.slice(0, limit);
    };
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdoutTotal += chunk.length; stdout = collect(stdout, chunk);inputController?.observe('stdout',chunk);if(!options.privateInput)options.onOutput?.('stdout',chunk); });
    child.stderr.on("data", (chunk: string) => { stderrTotal += chunk.length; stderr = collect(stderr, chunk);inputController?.observe('stderr',chunk);if(!options.privateInput)options.onOutput?.('stderr',chunk); });
    const timer = setTimeout(() => { timedOut = true; if(process.platform!=="win32"&&child.pid){try{process.kill(-child.pid,"SIGKILL");}catch{}}else child.kill(); }, options.timeoutMs ?? 30_000);
    child.on("error", error => { if(settled)return;settled=true;clearTimeout(timer);clearInterval(revisionWatch);inputController?.stop();options.signal?.removeEventListener('abort',abort); reject(options.privateInput?Error('Private-input process launch failed; inspect state before retrying.'):error); });
    child.on("close", (exitCode, signal) => {
      if(settled)return;settled=true;
      clearTimeout(timer);
      clearInterval(revisionWatch);inputController?.stop();
      options.signal?.removeEventListener('abort',abort);
      if(options.inputValid&&!options.inputValid())credentialChanged=true;
      if(options.privateInput){const secrets=options.privateInput.map(s=>s.value);stdout=truncated?'[private output omitted: limit exceeded]':redactPrivate(stdout,secrets);stderr=truncated?'[private output omitted: limit exceeded]':redactPrivate(stderr,secrets);}
      resolve({ stdout, stderr, exitCode, signal, timedOut, truncated, ...(interrupted?{interrupted:true}:{}),
        ...(credentialChanged?{credentialChanged:true}:{}),
        ...(options.privateInput?{private_input:{lines_submitted:inputController?.submitted??0,lines_planned:options.privateInput.length}}:{}),
        ...(truncated ? { output: { limit,
          stdout: { total: stdoutTotal, omitted: options.privateInput?stdoutTotal:stdoutTotal - stdout.length },
          stderr: { total: stderrTotal, omitted: options.privateInput?stderrTotal:stderrTotal - stderr.length },
        } } : {}) });
    });
    // A process can exit before consuming stdin. Its exit status remains authoritative.
    child.stdin.on("error", () => {});
    if(options.privateInput)inputController=privateInput(child.stdin,options.privateInput,()=>!interrupted&&!timedOut&&!credentialChanged&&(options.inputValid?.()??true));
    else child.stdin.end(options.input ?? "");
  });
}

export function shellCommand(command: string): { executable: string; args: string[] } {
  return process.platform === "win32"
    ? { executable: "powershell.exe", args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command] }
    : { executable: "/bin/sh", args: ["-c", command] };
}
