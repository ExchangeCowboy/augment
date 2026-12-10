// Offline browser acceptance only. No owner roots or live model credentials.
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const stock=resolve(process.env.AUGMENT_BROWSER_PRODUCT??resolve(import.meta.dirname,'../..'));
const {initializeData}=await import(pathToFileURL(join(stock,'app/paths.ts')).href);
const {loadConfig}=await import(pathToFileURL(join(stock,'app/config.ts')).href);
const {startWebUI}=await import(pathToFileURL(join(stock,'app/webui/server.ts')).href);
const root=await mkdtemp(join(tmpdir(),'augment-activity-browser-'));
await initializeData(stock,root);
if(process.env.AUGMENT_BROWSER_DENSE==='1'){
 const {RememberStore}=await import(pathToFileURL(join(stock,'mods/remember/store.ts')).href);
 await new RememberStore(root).save('synthetic-density',Array.from({length:23500},(_,i)=>({role:i%2?'assistant':'user',content:'Offline synthetic density '+i})));
}
await writeFile(join(root,'config/webui.toml'),'bind="127.0.0.1"\nrequire_password=false\n');
await writeFile(join(root,'config/mods.toml'),'[mods]\nload-skill=true\nrun-command=true\nedit-file=true\nclock=true\nremember=true\nvault=true\ndiagnostics=true\n');
await writeFile(join(root,'config/augment.toml'),'webui=true\n[access]\nlevel=5\n[onboarding]\nfirst_run=false\n[skill_learning]\nbackground=false\nforeground=true\n');
let round=0,mapCalls=0;
const server=await startWebUI({root:stock,dataRoot:root,port:0,config:await loadConfig(join(root,'config/augment.toml')),providerFactory:()=>{
 let step=0;const serial=round++;
 return {async next(input:any){
  const query=input.history.findLast((e:any)=>e.role==='user')?.content??'';
  // File gates hold native foreground inference for offline Memory Map acceptance.
  // The existing vault branch separately holds a real tool's private interaction.
  if(query==='map tool')return step++===0?{kind:'tool',tool:'load-skill',arguments:{name:'command-runner-use'}}:step===2?{kind:'tool',tool:'run-command',arguments:{command:'printf once >> map-effect; sleep 30; printf duplicate >> map-effect',goal:'Offline cancellable tool',timeout_ms:60000}}:{kind:'reply',message:'Offline command complete.'};
  if(query==='Hey there')return {kind:'reply',message:'Hello from the offline fixture.'};
  if(query.startsWith('map ')){
   await writeFile(join(root,'map-calls'),String(++mapCalls));
   while(!input.signal?.aborted){try{await readFile(join(root,'map-release'));break;}catch{}await new Promise(r=>setTimeout(r,40));}
   if(query.includes('fail'))throw Error('Synthetic offline provider failure');
   return {kind:'reply',message:'Offline held thinking complete.'};
  }
  if(query.includes('vault'))return step++===0?{kind:'tool',tool:'vault',arguments:{action:'add',type:'local',friendlyname:'Browser synthetic login'}}:{kind:'reply',message:'Offline vault flow complete.'};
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
