import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {Tools} from '../../app/tools.ts';
import {Skills} from '../../app/skills.ts';
import {ModRegistry} from '../../app/mods.ts';
const product=resolve(import.meta.dirname,'../..');
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'augment-tool-usage-'));
 await mkdir(join(root,'config'));await mkdir(join(root,'skills'));
 await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nremember=true\n');
 const tools=new Tools({skills:new Skills(join(root,'skills'),'unused'),cwd:root,toolRoot:join(product,'tools'),mods:new ModRegistry(join(product,'mods'),join(root,'config'))});
 return {root,tools};
}
test('remember actions use native validation without guide gates',async()=>{
 const {root,tools}=await fixture();try{
  await tools.skills.catalog();
  for(const action of ['search','more','all','correct','forget']){
   const result=await tools.execute('remember',action==='search'?{action,query:'fixture'}:{action,reference:'m-1'});
   if(action==='search')assert.equal(result.ok,true,result.error);
   assert.doesNotMatch(result.error??'',/load-skill|usage guide/);assert.equal(tools.loaded.size,0);
  }
 }finally{await rm(root,{recursive:true,force:true});}
});
