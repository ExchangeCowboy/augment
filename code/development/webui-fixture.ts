#!/usr/bin/env node
/** Stock-only offline acceptance launcher. Never reads installed owner belongings. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { initializeData } from '../app/paths.ts';
const source=resolve(import.meta.dirname,'..'),workspace=resolve(source,'..');
const installed=process.argv.includes('--installed');
const fixture=join(workspace,'testing','work','webui-v1-fixture');
await mkdir(fixture,{recursive:true});
const marker=join(fixture,'.webui-stock-fixture');
try{if(await readFile(marker,'utf8')!=='augment-webui-v1-stock\n')throw Error('Invalid fixture marker');}
catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;if((await readdir(fixture)).length)throw Error('Refusing to seed a nonempty unmarked directory');await writeFile(marker,'augment-webui-v1-stock\n',{flag:'wx'});}
await initializeData(source,fixture);
const config=join(fixture,'config','augment.toml');
let text=await readFile(config,'utf8');
text=text.replace(/first_run\s*=\s*true/,'first_run = false');
await writeFile(config,text);
// Isolated fixture settings only; the real command-runner and skill dispatch remain enabled.
for(const name of ['a2a','clock','memory_indexer','cortex'])await writeFile(join(fixture,'config',name+'.toml'),'enabled = false\n');
const app=installed?join(workspace,'augment','app','cli.ts'):join(source,'app','cli.ts');
console.log(`Stock fixture: ${fixture}\nRuntime: ${app}`);
const child=spawn(process.execPath,[app,'webui','--demo'],{env:{...process.env,AUGMENT_DATA_DIR:fixture},stdio:'inherit'});
const stop=()=>child.kill('SIGTERM');process.once('SIGINT',stop);process.once('SIGTERM',stop);
child.on('exit',(code,signal)=>{process.off('SIGINT',stop);process.off('SIGTERM',stop);process.exitCode=code??(signal?1:0);});
