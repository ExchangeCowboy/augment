import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {effectSettings} from '../../app/webui/effect-settings.ts';
test('legacy color preset maps to clean symbols, while missing selection defaults mixed and explicit choices survive',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'effects-compatibility-'));try{const store=effectSettings(dir),base={revision:7,enabled:false,duration:1700};for(const preset of ['orange','mixed','clean','binary',undefined,'',null]){const legacy={...base,...(preset!==undefined?{preset}:{})};await writeFile(join(dir,'effects.json'),JSON.stringify(legacy));const actual=await store.get();assert.deepEqual(actual,{...base,preset:preset==='orange'?'clean':preset||'mixed'});assert.deepEqual(JSON.parse(await readFile(join(dir,'effects.json'),'utf8')),legacy,'read never rewrites owner preferences');}assert.equal((await store.save({...base,preset:'orange'})).preset,'clean');const html=await readFile(new URL('../../app/webui/assets/admin.html',import.meta.url),'utf8');assert(!html.includes('Augment Orange'));}finally{await rm(dir,{recursive:true,force:true});}
});
