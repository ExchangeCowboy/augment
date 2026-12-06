// Offline browser acceptance only. No owner roots or live model credentials.
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeData} from '../../app/paths.ts';
import {loadConfig} from '../../app/config.ts';
import {startWebUI} from '../../app/webui/server.ts';
const stock=resolve(import.meta.dirname,'../..');
const root=await mkdtemp(join(tmpdir(),'augment-activity-browser-'));
await initializeData(stock,root);
await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nedit-file=true\nclock=true\nremember=true\n');
await writeFile(join(root,'config/augment.toml'),'webui=true\n[access]\nlevel=5\n[onboarding]\nfirst_run=false\n[skill_learning]\nbackground=false\nforeground=true\n');
let round=0;
const server=await startWebUI({root:stock,dataRoot:root,port:0,config:await loadConfig(join(root,'config/augment.toml')),providerFactory:()=>{
 let step=0;const serial=round++;
 return {async next(input){
  const query=input.history.findLast(e=>e.role==='user')?.content??'';
  if(!query.includes('events'))return {kind:'reply',message:Array.from({length:45},(_,i)=>`Paragraph ${i}: ordinary synthetic conversation content for reading-position acceptance. This is an offline fixture, not a model response.`).join('\n\n')};
  await new Promise(r=>setTimeout(r,180));
  const n=step++;
  if(n===0)return {kind:'tool',tool:'load-skill',arguments:{name:'apply-patch-use'}};
  if(n<=7){const name=`browser-${serial}-${n}`,text=`---\nname: ${name}\ndescription: Browser-only fixture\n---\nSynthetic reusable instruction.\n`;
   return {kind:'tool',tool:'edit-file',arguments:{patch:`*** Begin Patch\n*** Add File: ../skills/custom/${name}/SKILL.md\n${text.trimEnd().split('\n').map(s=>'+'+s).join('\n')}\n*** End Patch`}};}
  if(n===8)return {kind:'tool',tool:'load-skill',arguments:{name:'clock-use'}};
  if(n<21)return {kind:'tool',tool:'clock',arguments:{}};
  return {kind:'reply',message:'Offline event fixture complete. Ordinary assistant reply remains in conversation.'};
 }};
}});
console.log(JSON.stringify({url:server.url,root,pid:process.pid}));
const stop=async()=>{await server.close();process.exit(0);};process.once('SIGTERM',stop);process.once('SIGINT',stop);
