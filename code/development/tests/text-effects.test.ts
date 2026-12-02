import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {JSDOM} from 'jsdom';

test('text effects validate exact settings, persist private revisioned snapshots and reject stale clients',async()=>{
 const module=await import('../../app/webui/effect-settings.ts');
 const dir=await mkdtemp(join(tmpdir(),'augment-effects-'));
 try{const store=module.effectSettings(dir);const initial=await store.get();assert.deepEqual(initial,{revision:0,enabled:true,preset:'clean',duration:800});
 for(const patch of [{duration:49},{duration:3001},{duration:NaN},{duration:1.5},{enabled:'true'},{preset:'arbitrary'},{extra:true},{revision:-1}])assert.throws(()=>module.validateEffects({...initial,...patch}));
 const next=await store.save({...initial,duration:3000,preset:'binary'});assert.equal(next.revision,1);assert.deepEqual(await module.effectSettings(dir).get(),next);assert.equal((await stat(join(dir,'effects.json'))).mode&0o777,0o600);
 await assert.rejects(store.save(initial),/another browser/);const saved=await store.save({...next,enabled:false});assert.equal(saved.enabled,false);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('reusable reveal owns stable keys, total deadlines, input exclusion and reduced-motion cancellation',async()=>{
 const dom=new JSDOM('<div id="panel"><h2>Heading</h2><div id="text">Exact clean text</div><form id="composer"><textarea placeholder="Untouched">input</textarea><span>typing</span></form><input value="edit"></div>',{runScripts:'outside-only',pretendToBeVisual:true,url:'http://localhost'});
 try{const w=dom.window as any;w.matchMedia=()=>({matches:false,addEventListener(){}});w.HTMLCanvasElement.prototype.getContext=()=>({setTransform(){},clearRect(){},fillRect(){},fillText(){},save(){},restore(){},beginPath(){},rect(){},clip(){}});w.Range.prototype.getClientRects=()=>[{x:10,y:10,left:10,top:10,right:20,bottom:30,width:10,height:20}];
 w.eval(await readFile(new URL('../../app/webui/assets/reveal.js',import.meta.url),'utf8'));const reveal=w.AugmentReveal;assert.equal(typeof reveal.configure,'function','configurable reusable engine');
 reveal.configure({enabled:true,preset:'clean',duration:3000});const panel=w.document.getElementById('panel');const before=panel.innerHTML;reveal.reveal(panel,{key:'panel'});assert.equal(panel.innerHTML,before);assert.equal(w.document.querySelectorAll('canvas[data-text-reveal]').length,1);const canvas=w.document.querySelector('canvas');assert.equal(canvas.getAttribute('aria-hidden'),'true');assert.equal(canvas.dataset.duration,'3000');
 reveal.reveal(panel,{key:'panel'});assert.equal(w.document.querySelectorAll('canvas').length,1);reveal.configure({enabled:false,preset:'clean',duration:3000});assert.equal(w.document.querySelectorAll('canvas').length,0);reveal.reveal(panel,{key:'disabled'});assert.equal(w.document.querySelectorAll('canvas').length,0);
 reveal.configure({enabled:true,preset:'orange',duration:50});reveal.reveal(panel,{key:'disabled'});assert.equal(w.document.querySelectorAll('canvas').length,0,'disabled appearances are baselined');reveal.reveal(panel,{key:'panel',force:true});assert.equal(w.document.querySelectorAll('canvas').length,1);await new Promise(r=>setTimeout(r,100));assert.equal(w.document.querySelectorAll('canvas').length,0);
 w.matchMedia=()=>({matches:true,addEventListener(){}});reveal.reveal(panel,{key:'reduced'});assert.equal(w.document.querySelectorAll('canvas').length,0);assert.equal(panel.innerHTML,before);
 }finally{dom.window.close();}
});
