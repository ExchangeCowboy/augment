import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {JSDOM} from 'jsdom';
import {widgetSettings} from '../../app/webui/widget-settings.ts';
const assets=resolve(import.meta.dirname,'../../app/webui/assets');
test('independent panel preference is server-owned across fresh browsers and responsive clamps do not save it',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'panel-preference-')),store=widgetSettings(dir);const browsers:JSDOM[]=[];
 async function open(width=1440){const dom=new JSDOM(await readFile(join(assets,'index.html'),'utf8'),{url:'http://127.0.0.1/',runScripts:'outside-only'});browsers.push(dom);const w=dom.window;Object.defineProperty(w,'innerWidth',{value:width,writable:true});(w as any).structuredClone=structuredClone;w.eval(await readFile(join(assets,'dock.js'),'utf8'));await (w as any).AugmentDock.init(async(p:string,body?:unknown)=>p==='/api/widgets'?(body?store.save(body):store.get()):p==='/api/self'?{id:'Fixture'}:p==='/api/mod-widgets'?{widgets:[]}:{records:[]});return w;}
 try{let w=await open();(w.document.getElementById('corner-left') as HTMLElement).click();await new Promise(r=>setTimeout(r,30));assert.deepEqual((await store.get()).panels,{left:true,right:false});w=await open();assert(w.document.body.classList.contains('left-collapsed'));assert(!w.document.body.classList.contains('right-collapsed'));(w.document.getElementById('corner-right') as HTMLElement).click();await new Promise(r=>setTimeout(r,30));assert.deepEqual((await store.get()).panels,{left:true,right:true});const before=await store.get();w=await open(390);(w as any).innerWidth=1440;w.dispatchEvent(new w.Event('resize'));assert(w.document.body.classList.contains('left-collapsed'));assert(w.document.body.classList.contains('right-collapsed'));assert.deepEqual(await store.get(),before);
 }finally{for(const dom of browsers)dom.window.close();await rm(dir,{recursive:true,force:true});}
});
