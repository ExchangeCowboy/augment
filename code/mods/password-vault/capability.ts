import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parse} from '../../app/dependencies/toml.ts';
import type {Tools} from '../../app/tools.ts';
/** Read retained settings without seeding defaults or enabling a legacy advertisement. */
export function legacyVaultSettings(tools:Tools,name:string):Record<string,unknown>{
 const path=join(tools.root,'config',name+'.toml');
 const defaults=name==='password-vault'?JSON.parse(readFileSync(new URL('./full-tool.json',import.meta.url),'utf8')).defaults:{enabled:true};
 return existsSync(path)?{...defaults,...parse(readFileSync(path,'utf8'))}:defaults;
}
export function vaultScopeEnabled(tools:Tools,mode:'full'|'lite',action?:string):boolean{
 const mod=mode==='full'?'password-vault':'password-vault-lite';
 if(!tools.enabled('vault')||!tools.mods?.available(mod))return false;
 const legacy=mode==='full'?'password-vault':'vault-'+action;
 if(mode==='lite'&&!action)return false;
 try{return tools.settings[legacy]!==false&&legacyVaultSettings(tools,legacy).enabled===true;}catch{return false;}
}
