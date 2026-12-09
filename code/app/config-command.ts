import { readFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { homedir, userInfo } from 'node:os';
import { spawn } from 'node:child_process';
import { ConfigTerminal, ConfigCancelled } from './config-terminal.ts';
import { loadConfig, parseConfig, providerConfigured, type ProviderSettings } from './config.ts';
import { parse } from 'smol-toml';
import { configText } from './config-text.ts';
import { setupText } from './setup.ts';
import { commitConfiguration } from './config-transaction.ts';
import { providerURL } from './provider-url.ts';
import { discoverModels } from './model-discovery.ts';
import { findCodex } from './providers/codex-path.ts';
import { requireChatGPTLogin } from './providers/codex-login.ts';
import { runProcess } from './process.ts';
import { discoverCodexModels, type CodexModel } from './providers/codex-models.ts';

export type ConfigIO = Pick<ConfigTerminal,'ask'|'print'|'select'|'radio'|'ports'|'external'|'check'>;
export type ConfigExecute = (executable:string,args:string[],cwd:string)=>Promise<void>;
const execute:ConfigExecute = async(executable,args,cwd)=>{
  const env={...process.env};delete env.OPENAI_API_KEY;delete env.CODEX_API_KEY;
  await new Promise<void>((resolve,reject)=>{
    const child=spawn(executable,args,{cwd,env,stdio:'inherit'});
    child.once('error',()=>reject(new Error('Could not start the required runtime.')));
    child.once('exit',code=>code===0?resolve():reject(new Error('Runtime operation failed or was cancelled.')));
  });
};
export async function configureCodex(root:string,data:string,io:ConfigIO,options:{find?:()=>string;execute?:ConfigExecute;verify?:(path:string)=>Promise<void>}={}):Promise<void> {
  const find=options.find??(()=>findCodex());const run=options.execute??execute;
  const manifest=await readFile(join(root,'app/package.json'),'utf8').catch(()=>readFile(join(root,'package.json'),'utf8'));
  const version=JSON.parse(manifest).dependencies?.['@openai/codex'];
  if(typeof version!=='string'||!/^\d+\.\d+\.\d+$/.test(version))throw new Error('Pinned Codex dependency is unavailable.');
  let executable:string;
  try {
    executable=find();
    const result=await runProcess(executable,['--version'],{cwd:data,timeoutMs:10000});
    const reported=result.stdout.match(/^codex-cli (\d+)\.(\d+)\.(\d+)/m);
    const minimum=version.split('.').map(Number),actual=reported?.slice(1).map(Number);
    const compatible=actual && actual.some((part,i)=>part>minimum[i] && actual.slice(0,i).every((v,j)=>v===minimum[j])) || actual?.every((part,i)=>part===minimum[i]);
    if(result.exitCode!==0||!compatible)throw new Error();
  } catch(error) {
    if(process.env.AUGMENT_CODEX_BIN)throw new Error('The selected AUGMENT_CODEX_BIN is unavailable or incompatible. Repair it, then retry.');
    io.print('Installing the Augment-only pinned Codex runtime.');
    // Never npm -g, and never borrow or modify another agent runtime.
    const runtime=join(data,'app/runtime/codex');await mkdir(runtime,{recursive:true});
    await io.external(()=>run('npm',['install','--prefix',runtime,'--no-audit','--no-fund',`@openai/codex@${version}`],data));
    executable=find();
  }
  io.check();
  io.print('Sign in using the Codex ChatGPT device login. Open the displayed URL on your computer and enter the code.');
  await io.external(()=>run(executable,['-c','forced_login_method="chatgpt"','login','--device-auth'],data));
  await (options.verify??requireChatGPTLogin)(executable);
  io.check();
}

/** Preserve explicit A2A commissioning; fresh installs use owner-local native dispatch. */
export async function configureService(root:string,data:string,options:{run?:import('./install-service.ts').ServiceRun}={}):Promise<void> {
  const {ModRegistry}=await import('./mods.ts');const {Tools}=await import('./tools.ts');const {Skills}=await import('./skills.ts');
  const settings=await loadConfig(join(data,'config/augment.toml'));
  if(!providerConfigured(settings.provider))throw new Error('No provider configured. Finish augment config before configuring a service.');
  const mods=new ModRegistry(join(root,'mods'),join(data,'config'));
  const tools=new Tools({skills:new Skills(join(data,'skills'),join(data,'skills/.revisions')),cwd:join(data,'workspace'),settings:settings.tools,toolRoot:join(root,'tools'),mods});
  const commissioned=await mods.extension<boolean>('configuredService',tools)??false;

  const {installService}=await import('./install-service.ts');
  await installService({cli:join(root,'app/cli.ts'),node:process.execPath,data,configHome:process.env.XDG_CONFIG_HOME??join(homedir(),'.config'),username:userInfo().username,mode:commissioned?'serve':'daemon',...options});
}

export async function runConfig(root:string,data:string,io:ConfigIO,options:{codex?:()=>Promise<void>;verifyCodex?:()=>Promise<void>;models?:()=>Promise<CodexModel[]>;service?:()=>Promise<void>;commit?:typeof commitConfiguration}={}):Promise<void> {
  const file=join(data,'config/augment.toml');
  const before=await readFile(file,'utf8');const current=await loadConfig(file);
  const type=await io.select();
  const existing=providerConfigured(current.provider)&&(current.provider.type??'codex')===type;
  const reuse=type==='codex'
    ? await io.radio('ChatGPT configuration',[
      {id:'existing',label:'Use existing configuration'},
      {id:'setup',label:'Reauthenticate with Codex'}
    ])==='existing'
    : existing && await io.radio('Custom API configuration',[
      {id:'existing',label:'Use existing configuration'},
      {id:'setup',label:'Reconfigure endpoint and authentication'}
    ])==='existing';
  const modelOnly=!!reuse&&existing;
  let provider:ProviderSettings=modelOnly?{...current.provider}:{type};let key='';
  const retry=async(message:string)=>{
    io.print(message);
    for(;;){const answer=(await io.ask('Retry or cancel? (R/c): ')).trim().toLowerCase();if(['','r','retry'].includes(answer))return;if(['c','cancel'].includes(answer))throw new ConfigCancelled();}
  };
  if(type==='codex') {
    if(reuse) {
      try{await (options.verifyCodex??(()=>requireChatGPTLogin(findCodex())))();io.check();}
      catch(error){if(error instanceof ConfigCancelled)throw error;throw new Error('Existing Codex sign-in is unavailable. Run augment config, select OpenAI Subscription, then Reauthenticate with Codex to sign in again. Nothing was saved.');}
    } else {
      for(;;)try{await (options.codex??(()=>configureCodex(root,data,io)))();break;}catch(error){if(error instanceof ConfigCancelled)throw error;await retry(error instanceof Error?error.message:'Codex setup failed.');}
    }
    const previous=(current.provider.type??'codex')==='codex'?current.provider.model:undefined;
    delete provider.model;
    let models:CodexModel[]=[];
    try{models=await (options.models??discoverCodexModels)();io.check();}catch(error){if(error instanceof ConfigCancelled)throw error;io.print('Codex model discovery unavailable. No new model IDs can be selected; keep the configured choice or use the Codex default.');}
    const choice=await io.radio('Select a model',[
      {id:'keep',label:`Keep configured model: ${previous??'Codex default (not resolved by Augment)'}`},
      {id:'default',label:'Codex default (no explicit model)'},
      ...models.map((row,i)=>({id:String(i),label:row.model+(row.isDefault?' (catalog default)':'')}))
    ]);
    if(choice==='keep'){if(previous)provider.model=previous;}
    else if(choice!=='default')provider.model=models[Number(choice)].model;
  } else if(modelOnly) {
    // Read the configured source only; never replace or rewrite the credential file.
    let secret:string|undefined;
    if(provider.api_key_file) {
      try{secret=(await readFile(provider.api_key_file,'utf8')).trim();}catch{throw new Error('Existing API key file is unavailable. Repair it or select Reconfigure endpoint and authentication. Nothing was saved.');}
      if(!secret)throw new Error('Existing API key file is empty. Repair it or select Reconfigure endpoint and authentication. Nothing was saved.');
    }
    if(provider.api_key_env&&!process.env[provider.api_key_env]?.trim())throw new Error(`Existing API key environment variable ${provider.api_key_env} is missing. Set it or select Reconfigure endpoint and authentication. Nothing was saved.`);
    const models=await discoverModels(provider.base_url!,provider.api_key_env,4000,secret);io.check();
    if(!models.length)throw new Error('Could not discover models using the existing endpoint and authentication. Check the server and credentials, or select Reconfigure endpoint and authentication. Nothing was saved.');
    const choice=await io.radio('Select a model',[
      {id:'keep',label:`Keep configured model: ${provider.model}`},
      ...models.map((id,i)=>({id:String(i),label:id}))
    ]);
    if(choice!=='keep')provider.model=models[Number(choice)];
  } else {
    for(;;) {
      io.ports();
      const base=(await io.ask('Enter the URL for the custom endpoint (Leave blank for "http://127.0.0.1:11434/v1"): ')).trim()||'http://127.0.0.1:11434/v1';
      try {
        providerURL(base);
        key=(await io.ask('Enter the API Key (Most local models do not require this, leave blank to skip this): ',true)).trim();
        const models=await discoverModels(base,undefined,4000,key);io.check();
        if(!models.length)throw new Error('Connection failed or no usable models found. Check URL, authentication, and server model availability. Nothing was saved.');
        const choice=await io.radio('Select a model',models.map((id,i)=>({id:String(i),label:id})));
        const model=models[Number(choice)];
        provider={type,base_url:base,model,...(key?{api_key_file:join(data,'config/custom-api.key')}:{})};break;
      }catch(error){key='';if(error instanceof ConfigCancelled)throw error;await retry('Could not connect to that endpoint or discover its models. Nothing was saved.');}
    }
  }
  if(modelOnly) {
    io.check();parseConfig({...current,provider});
    const structure=parse(before);
    const saved=structure.provider as Record<string,unknown>;
    if(provider.model===undefined) {
      delete saved.model;
      // Legacy model-only settings imply Codex; keep that provider configured on clear.
      if(!current.provider.type)saved.type='codex';
    } else saved.model=provider.model;
    const content=configText(before,structure,{refreshGuidance:false});
    await (options.commit??commitConfiguration)([{path:file,before,content}],join(data,'app/temp'));
    io.print('Model saved. Restart Augment to use it. Existing connection and service settings kept.');
    return;
  }
  let service=false;
  for(;;) {
    const answer=(await io.ask('Configure the Augment to run as a service? (Y/n): ')).trim().toLowerCase();
    if(['','y','yes'].includes(answer)){service=true;break;}if(['n','no'].includes(answer))break;io.print('Answer Y or n.');
  }
  io.check();
  const content=setupText(before,parseConfig({...current,provider}));
  const changes:{path:string;before:string|null;content:string}[]=[];
  if(key) {const path=provider.api_key_file!;changes.push({path,before:await readFile(path,'utf8').catch(error=>{if(error.code==='ENOENT')return null;throw error;}),content:key});}
  changes.push({path:file,before,content});
  await (options.commit??commitConfiguration)(changes,join(data,'app/temp'));
  if(service) {
    for(;;)try{await (options.service??(()=>configureService(root,data)))();io.print('Augment service configured.');break;}
    catch(error){io.print(error instanceof Error?error.message:'Service configuration failed.');
      const answer=(await io.ask('Retry service, finish without service, or cancel? (r/N/c): ')).trim().toLowerCase();
      if(['r','retry'].includes(answer))continue;
      if(['','n','no'].includes(answer)){io.print('No service was configured.');break;}
      throw new ConfigCancelled();
    }
  }
  io.print('Configuration saved. Run augment to start terminal chat.');
}

export async function configCommand(root:string,data:string):Promise<void> {
  const io=new ConfigTerminal();try{await runConfig(root,data,io);}finally{io.close();}
}
