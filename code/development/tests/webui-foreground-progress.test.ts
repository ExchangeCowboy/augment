import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const assets=new URL('../../app/webui/assets/',import.meta.url);
const until=async(check:()=>boolean)=>{for(let n=0;n<200&&!check();n++)await new Promise(r=>setTimeout(r,5));assert.ok(check(),'fixture state did not arrive');};
async function fixture(){
 const dom=new JSDOM(await readFile(new URL('index.html',assets),'utf8'),{url:'http://127.0.0.1:9007',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document;
 const data:any={id:'one',title:'Synthetic foreground',created:'2026-01-01',updated:'2026-01-01',busy:false,error:null,history:[],activity:[]};let effects:Promise<any>|undefined,effectsEntered=false,list:Promise<any>|undefined,listEntered=false,rejectAdmission=false;
 w.matchMedia=()=>({matches:false}) as any;w.setInterval=((fn:any)=>{(w as any).tick=fn;return 0;}) as any;
 (w as any).AugmentDock={init:async()=>({refreshCommunications(){}})};(w as any).AugmentWidgets={conversations(){},activity(){}};(w as any).AugmentReveal={configure(){},reveal(){}};
 w.fetch=(async(path:any,options:any)=>{const p=String(path);let value:any;
  if(p==='/api/presentation')value={name:'Fixture',accent:'#169CAC'};
  else if(p==='/api/effects'){if(effects){effectsEntered=true;value=await effects;}else value={enabled:false};}
  else if(p==='/api/sessions'&&list){listEntered=true;value=await list;}
  else if(p==='/api/sessions'||p.startsWith('/api/sessions?'))value={sessions:[structuredClone(data)],work:{working:data.busy}};
  else if(p.endsWith('/draft'))value={text:'',revision:0};
  else if(p.endsWith('/turn')){if(rejectAdmission)return {ok:false,status:503,json:async()=>({error:'Synthetic admission refused; no work accepted'})};data.busy=true;value={id:data.id,busy:true};}
  else value=structuredClone(data);
  return {ok:true,status:p.endsWith('/turn')?202:200,json:async()=>value};
 }) as any;
 w.eval(await readFile(new URL('private-entry.js',assets),'utf8'));
 w.eval(await readFile(new URL('ui.js',assets),'utf8'));await until(()=>!(d.getElementById('message') as HTMLTextAreaElement).disabled&&d.getElementById('turn-status')!.dataset.connected==='true');
 return {dom,w,d,data,rejectAdmission(){rejectAdmission=true;},holdList(){listEntered=false;const snapshot={sessions:[structuredClone(data)],work:{working:data.busy}};let release!:()=>void;list=new Promise(r=>release=()=>{list=undefined;r(snapshot);});return {release,entered:()=>listEntered};},holdEffects(){effectsEntered=false;let release!:()=>void;effects=new Promise(r=>release=()=>{effects=undefined;r({enabled:false});});return {release,entered:()=>effectsEntered};},tick(){(w as any).tick();}};
}
test('authoritative foreground busy is rendered before a slow optional effects refresh',async()=>{
 const f=await fixture();const held=f.holdEffects();try{f.data.busy=true;f.tick();await until(held.entered);assert.equal(f.d.body.classList.contains('working'),true);assert.equal(f.d.getElementById('turn-status')!.textContent,'Working');assert.equal((f.d.getElementById('interrupt') as HTMLButtonElement).hidden,false);}finally{held.release();await new Promise(r=>setTimeout(r,30));f.dom.window.close();}
});
test('pre-admission idle list response cannot erase a newer accepted foreground state',async()=>{
 const f=await fixture(),held=f.holdList();try{f.tick();await until(held.entered);(f.d.getElementById('message') as HTMLTextAreaElement).value='Synthetic turn';const submitted=(f.d.getElementById('composer') as any).onsubmit({preventDefault(){}});await until(()=>f.d.body.classList.contains('working'));
  const classes:string[]=[];const observer=new f.w.MutationObserver(()=>classes.push(f.d.body.className));observer.observe(f.d.body,{attributes:true,attributeFilter:['class']});held.release();await submitted;await new Promise(r=>setTimeout(r,30));observer.disconnect();assert.ok(classes.every(c=>c.split(' ').includes('working')));assert.equal(f.d.body.classList.contains('working'),true);
 }finally{held.release();await new Promise(r=>setTimeout(r,30));f.dom.window.close();}
});
test('a rejected admission retains the draft and never invents Working or Stop',async()=>{
 const f=await fixture();try{f.rejectAdmission();const input=f.d.getElementById('message') as HTMLTextAreaElement;input.value='Synthetic rejected turn';await (f.d.getElementById('composer') as any).onsubmit({preventDefault(){}});assert.equal(f.data.busy,false);assert.equal(f.d.body.classList.contains('working'),false);assert.equal((f.d.getElementById('interrupt') as HTMLButtonElement).hidden,true);assert.equal(input.value,'Synthetic rejected turn');assert.match(f.d.getElementById('error')!.textContent!,/no work accepted/);}finally{f.dom.window.close();}
});
test('accepted foreground admission shows Working immediately while polling is blocked',async()=>{
 const f=await fixture();const held=f.holdEffects();try{f.tick();await until(held.entered);const input=f.d.getElementById('message') as HTMLTextAreaElement;input.value='Synthetic turn';const submitted=(f.d.getElementById('composer') as any).onsubmit({preventDefault(){}});await until(()=>f.data.busy);await new Promise(r=>setTimeout(r,5));assert.equal(f.d.body.classList.contains('working'),true);assert.equal(f.d.getElementById('turn-status')!.textContent,'Working');assert.equal((f.d.getElementById('interrupt') as HTMLButtonElement).hidden,false);held.release();await submitted;}finally{held.release();await new Promise(r=>setTimeout(r,30));f.dom.window.close();}
});
