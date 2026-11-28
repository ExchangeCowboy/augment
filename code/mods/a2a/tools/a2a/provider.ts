import { mkdir, mkdtemp, symlink, lstat, rm, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import type { Provider, ProviderInput } from "../../../../app/types.ts";
import type { ProviderSettings } from "../../../../app/config.ts";
import { CodexProvider } from "../../../../app/providers/codex.ts";
import { HttpProvider } from "../../../../app/providers/http.ts";
import { findCodex } from "../../../../app/providers/codex-path.ts";

/** New, empty Codex runtime home. Reference only this host's official file login;
 * never copy tokens, owner config, AGENTS, skills, sessions or memory. No native
 * tools are enabled by the wrapped adapter. Not an OS sandbox for arbitrary code. */
export async function isolatedCodexEnvironment(root:string,source:NodeJS.ProcessEnv=process.env) {
 const parent=join(root,"app","temp");await mkdir(parent,{recursive:true,mode:0o700});
 if((await lstat(parent)).isSymbolicLink())throw new Error("Invalid peer provider temporary directory");
 const directory=await mkdtemp(join(parent,"a2a-codex-"));
 const env:NodeJS.ProcessEnv={};
 for(const key of ["PATH","HOME","USERPROFILE","SystemRoot","WINDIR","COMSPEC","PATHEXT","LOCALAPPDATA","APPDATA","LANG","LC_ALL","SSL_CERT_FILE","SSL_CERT_DIR"])if(source[key]!==undefined)env[key]=source[key];
 env.CODEX_HOME=directory;env.TMPDIR=parent;env.TEMP=parent;env.TMP=parent;
 try {
  const auth=join(resolve(source.CODEX_HOME??join(source.HOME??source.USERPROFILE??homedir(),".codex")),"auth.json");
  let stat;try{stat=await lstat(auth);}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
  if(stat){if(!stat.isFile()||stat.isSymbolicLink())throw new Error("Peer login requires this host's regular official file-auth entry");await symlink(auth,join(directory,"auth.json"),"file");}
 }catch(e){await rm(directory,{recursive:true,force:true});throw e;}
 return {env,async close(){await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}};
}
export function peerProvider(root:string,settings:ProviderSettings):Provider {
 let model:Provider|undefined;let isolated:Awaited<ReturnType<typeof isolatedCodexEnvironment>>|undefined;
 return {
  async next(input:ProviderInput){
   if(!model){
    const harness=await readFile(new URL("./peer-harness.md",import.meta.url),"utf8");
    if((settings.type??"codex")==="codex"){
     isolated=await isolatedCodexEnvironment(root);
     model=new CodexProvider({harness,model:settings.model,executable:findCodex(),environment:isolated.env});
    }else if(settings.type==="openai-compatible")model=new HttpProvider(settings,{harness,compactionHarness:harness,dreamHarness:harness});
    else throw new Error("Unsupported explicit peer provider; no fallback");
   }
   return model.next(input);
  },
  async close(){try{await model?.close?.();}finally{await isolated?.close();}}
 };
}
