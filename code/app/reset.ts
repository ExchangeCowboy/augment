import {fileURLToPath} from 'node:url';
import {dataDirectory} from './paths.ts';
export async function resetCommand(productRoot:string,scope:string|undefined):Promise<void>{
 if(!scope||!['memory','identity','all'].includes(scope))throw Error('Usage: augment reset memory|identity|all');
 if(process.platform!=='linux'||!process.execve)throw Error('Reset requires the supported Node 24+ Linux runtime.');
 const root=await dataDirectory(productRoot);
 const env:NodeJS.ProcessEnv={...process.env,PYTHONDONTWRITEBYTECODE:'1'};delete env.PYTHONHOME;delete env.PYTHONPATH;
 process.execve('/usr/bin/python3',['/usr/bin/python3',fileURLToPath(new URL('./reset.py',import.meta.url)),root,scope,productRoot],Object.fromEntries(Object.entries(env).filter((v):v is [string,string]=>v[1]!==undefined)));
}
