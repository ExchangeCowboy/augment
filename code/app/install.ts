import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {dirname,join,resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {access,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {homedir,userInfo} from 'node:os';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';

const product=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const exists=async(path:string)=>access(path).then(()=>true,()=>false);
let terminal=createInterface({input:stdin,output:stdout});
const ask=(question:string)=>terminal.question(question);
const yes=(answer:string,fallback=false)=>answer.trim()===''?fallback:/^(y|yes)$/i.test(answer.trim());
let launch=false;
let rollbackService:(()=>Promise<void>)|undefined;
try{
 if(process.platform!=='linux')throw new Error('This installer increment supports Linux only.');
 if(process.argv.length>2)throw new Error('Unknown installer option.');
 console.log('Augment Linux terminal installer.');
 if(!stdin.isTTY||!stdout.isTTY)throw new Error('Installation requires an interactive terminal.');
 if(await exists(join(product,'development')) && !process.env.AUGMENT_DATA_DIR)throw new Error('Source installer requires AUGMENT_DATA_DIR selecting a separate stock/test root. For normal installation use an extracted release.');
 const {dataDirectory,initializeData}=await import('./paths.ts');
 const data=await dataDirectory(product);
 await initializeData(product,data);
 const marker=join(data,'config/installer-complete');
 let fresh=!await exists(marker);
 if(fresh){
  // Source-owned stock hashes, never the live product config (product may equal data).
  const defaults:Record<string,string>=JSON.parse(await readFile(join(product,'app/installer-defaults.json'),'utf8'));
  const names=(await readdir(join(data,'config'))).filter(name=>name.endsWith('.toml'));
  if(names.length!==Object.keys(defaults).length)fresh=false;
  for(const name of names){
   if(createHash('sha256').update(await readFile(join(data,'config',name))).digest('hex')!==defaults[name])fresh=false;
  }
  if((await readdir(join(data,'memory/history'))).length)fresh=false;
 }
 const {runSetup}=await import('./setup.ts');
 if(!await runSetup(join(data,'config/augment.toml'),ask,console.log,{installer:true,fresh,onSaved:async files=>{
  if(process.env.AUGMENT_INSTALL_WORK)await writeFile(join(process.env.AUGMENT_INSTALL_WORK,'changes.json'),JSON.stringify(Object.fromEntries(files.map(file=>[relative(product,file.path),createHash('sha256').update(file.content).digest('hex')]))),{mode:0o600});
 }}))throw new Error('Setup cancelled. Chat was not launched.');
 const {loadConfig}=await import('./config.ts');
 const config=await loadConfig(join(data,'config/augment.toml'));
 if(config.provider.type==='codex'){
  const {findCodex}=await import('./providers/codex-path.ts');
  const {requireChatGPTLogin}=await import('./providers/codex-login.ts');
  const executable=findCodex();
  const {runProcess}=await import('./process.ts');
  const version=await runProcess(executable,['--version'],{cwd:data});
  if(version.exitCode!==0)throw new Error('Bundled Codex verification failed; rerun installer to repair dependencies.');
  try{await requireChatGPTLogin(executable);console.log('Your existing ChatGPT login is ready (credential contents are not read or printed).');}
  catch{
   if(!yes(await ask('Sign in to your own ChatGPT account with interactive Codex login now? (Y/n) '),true))throw new Error('ChatGPT login is required. No API-key fallback was selected.');
   const env={...process.env};delete env.OPENAI_API_KEY;delete env.CODEX_API_KEY;
   terminal.close();
   const code=await new Promise<number|null>((done,reject)=>{const child=spawn(executable,['login'],{stdio:'inherit',cwd:data,env});child.once('error',reject);child.once('exit',done);});
   if(code!==0)throw new Error('Codex login did not complete. Existing authentication was not copied or replaced by Augment.');
   // Reopen readline after the child owns the terminal.
   terminal=createInterface({input:stdin,output:stdout});
   await requireChatGPTLogin(executable);
  }
 }else if(config.provider.api_key_env && !process.env[config.provider.api_key_env]){
  throw new Error(`Set environment variable ${config.provider.api_key_env} privately, then rerun. Never paste the key into setup.`);
 }
 console.log('Optional service: starts Augment at boot and keeps it running after logout.');
 if(yes(await ask('Run Augment as a service? (Y/n) '),true)){
  const {installService,serviceRun}=await import('./install-service.ts');
  if(config.provider.api_key_env){
   const environment=await serviceRun('systemctl',['--user','show-environment']);
   if(!environment.stdout.split('\n').some(line=>line.startsWith(config.provider.api_key_env+'=')))throw new Error('API-key variable is absent from the user service manager. Configure it privately or rerun and choose no service.');
  }
  const target=await installService({cli:join(product,'app/cli.ts'),node:process.execPath,data,webui:config.webui,onOwnership:async owned=>{
   if(process.env.AUGMENT_INSTALL_WORK){const flag=join(process.env.AUGMENT_INSTALL_WORK,'retain');if(owned)await writeFile(flag,'service setup pending\n',{mode:0o600});else await rm(flag,{force:true});}
  },onReady:rollback=>{rollbackService=rollback;},username:userInfo().username,configHome:process.env.XDG_CONFIG_HOME??join(homedir(),'.config')});
  console.log(`Verified enabled/active native user service: ${target}. Logs: journalctl --user -u augment.service. Stop: systemctl --user disable --now augment.service. Linger is retained until you explicitly disable it.`);
 }
 await writeFile(marker,`Augment setup complete v2\n${process.env.AUGMENT_INSTALL_TOKEN??''}\n`,{mode:0o600});
 console.log('Setup complete. Starting terminal chat.');
 launch=true;
}catch(error){
 if(rollbackService)await rollbackService().catch(async()=>{
  if(process.env.AUGMENT_INSTALL_WORK)await writeFile(join(process.env.AUGMENT_INSTALL_WORK,'retain'),'service rollback needs review\n');
 });
 console.error(`Installation stopped: ${error instanceof Error?error.message:String(error)}`);process.exitCode=1;
}
finally{terminal.close();}
if(launch){
 const code=await new Promise<number|null>((done,reject)=>{const child=spawn(process.execPath,[join(product,'app/cli.ts'),'chat'],{stdio:'inherit',env:process.env});child.once('error',reject);child.once('exit',done);});
 process.exitCode=code??1;
}
