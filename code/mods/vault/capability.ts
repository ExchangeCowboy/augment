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
 if(mode==='full'||!action||!tools.enabled('vault')||!tools.mods?.available('vault'))return false;
 const legacy='vault-'+action;
 try{
  const choices=parse(readFileSync(join(tools.root,'config/mods.toml'),'utf8')).mods as Record<string,unknown>;
  // Preserve a regular installation's explicit global tool denial on migration.
  if(choices?.['password-vault']===true&&choices?.['password-vault-lite']!==true&&(tools.settings['password-vault']===false||legacyVaultSettings(tools,'password-vault').enabled!==true))return false;
  return tools.settings[legacy]!==false&&legacyVaultSettings(tools,legacy).enabled===true;
 }catch{return false;}
}
