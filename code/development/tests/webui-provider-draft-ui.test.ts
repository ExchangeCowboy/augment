import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

// Exercise the real Admin controller: a new native provider draft changes the
// meaning of the capability control without discarding unrelated page edits.
for(const [provider,edited] of [['codex',false],['openai-compatible',false],['codex',true],['openai-compatible',true]] as const)test(`provider draft reconciles capability for ${provider}; explicit edit=${edited}`,async()=>{
 const html=await readFile(new URL('../../app/webui/assets/admin.html',import.meta.url),'utf8');
 const script=await readFile(new URL('../../app/webui/assets/configuration.js',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://127.0.0.1:9007/admin',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;let tick:()=>Promise<void>=async()=>{},draft=false;
 const settings=()=>({revisions:{config:'original',effects:'effects',mods:'mods',security:'security',providerDraft:draft?'new-draft':null},values:{agentName:'Original',accent:'#169CAC',vision:draft?(edited&&provider==='openai-compatible'):true,access:{level:3,paths:'',exclude:''},passwordRequired:true,mods:{},effects:{revision:0,enabled:true,preset:'mixed',duration:800},service:false},mods:[],serviceAvailable:false});
 w.setInterval=((callback:()=>Promise<void>)=>{tick=callback;return 1;}) as any;
 (w as any).fetch=async(path:string)=>({ok:true,json:async()=>path==='/api/settings'?settings():path==='/api/presentation'?{skins:[{name:'Teal',hex:'169CAC'}]}:path==='/api/runtime'?{state:'ready',effectiveProvider:'openai-compatible'}:{revision:'original',provider:draft?provider:'openai-compatible',model:'offline',vision:!draft,keySource:'none',settling:false,draftId:draft?'new-draft':null,flow:null}});
 try{
  w.eval(script);for(let i=0;i<20;i++)await new Promise(r=>setTimeout(r,0));
  const name=w.document.getElementById('agent-name') as HTMLInputElement;
  const vision=w.document.getElementById('http-vision') as HTMLInputElement;
  assert.equal(vision.checked,true);name.value='Retained ordinary draft';if(edited)vision.checked=false;
  // An HTTP capability draft is still editable; Codex's is catalog-owned.
  draft=true;await tick();for(let i=0;i<10;i++)await new Promise(r=>setTimeout(r,0));
  assert.equal(vision.checked,false,'old provider capability must not override the new native draft');
  assert.equal(name.value,'Retained ordinary draft');
  assert.equal((w.document.getElementById('save-changes') as HTMLButtonElement).disabled,false);
 }finally{w.close();}
});
