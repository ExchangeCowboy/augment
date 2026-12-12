import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {JSDOM} from 'jsdom';
test('dock preserves communication-clock ordering and reaches delayed records inserted between loaded pages',async()=>{
 const html=await readFile(new URL('../../app/webui/assets/index.html',import.meta.url),'utf8');
 const dom=new JSDOM(html,{url:'http://127.0.0.1/',runScripts:'outside-only',pretendToBeVisual:true});
 try{const w=dom.window;w.eval(await readFile(process.env.AUGMENT_TEST_DOCK_PATH??new URL('../../app/webui/assets/dock.js',import.meta.url),'utf8'));
  let records=Array.from({length:55},(_,i)=>({id:'message-'+i,sequence:i+1,at:new Date(100000-i*1000).toISOString(),sender:'Sender',recipient:'Receiver',kind:'reply',text:'exact '+i,taskId:'exchange'}));
  const api=async(url:string)=>{if(url==='/api/widgets'){const settings=(w as any).AugmentDock.defaults();settings.layout={axis:'x',ratio:.25,first:'backchatter',second:settings.layout};return settings;}if(url==='/api/self')return {id:'Observer',agents:[]};const p=new URL(url,'http://local').searchParams;const from=Number(p.get('before')??0);return {records:records.slice(from,from+25),next:from+25<records.length?String(from+25):null,notice:'test communication clock'};};
  const dock=await (w as any).AugmentDock.init(api);await new Promise(r=>setTimeout(r,20));
  const ids=()=>[...w.document.querySelectorAll('[data-communication-id]')].map((n:any)=>n.dataset.communicationId);
  assert.deepEqual(ids(),records.slice(0,25).map(r=>r.id),'browser must not re-sort timestamps by arrival sequence');
  const log=w.document.getElementById('backchatter-log')!;
  Object.defineProperties(log,{
    clientHeight:{value:300},scrollHeight:{get:()=>ids().length*120}
  });
  const scroll=async (top:number)=>{
    log.scrollTop=top;log.dispatchEvent(new w.Event('scroll'));
    await new Promise(r=>setTimeout(r,35));
  };
  await scroll(600);assert.equal(ids().length,25);
  await scroll(log.scrollHeight-log.clientHeight);assert.equal(ids().length,50);
  assert.equal(log.scrollTop,2700);assert.equal(log.tabIndex,0);
  assert.equal(w.document.querySelector('#backchatter-more'),null);
  const delayed={...records[30],id:'delayed-old-origin',sequence:1000};records.splice(30,0,delayed);await dock.refreshCommunications();assert.ok(ids().includes(delayed.id),'refresh re-reads the loaded time range, not only its first page');
  await scroll(log.scrollHeight-log.clientHeight);
  assert.deepEqual(ids(),records.map(r=>r.id));assert.equal(new Set(ids()).size,records.length);
  records=[...records].filter(r=>r.taskId==='exchange');await dock.openExchange('exchange');assert.equal(w.document.getElementById('backchatter-log')!.dataset.taskId,'exchange');
 }finally{dom.window.close();}
});
