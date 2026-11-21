import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {JSDOM} from 'jsdom';
test('stream batch boundaries follow raw arrival through closing Markdown without reenrolling settled text',async()=>{
 const dom=new JSDOM('',{runScripts:'outside-only'});try{const w=dom.window as any;w.eval(await readFile(new URL('../../app/webui/assets/markdown.js',import.meta.url),'utf8'));const md=w.AugmentMarkdown;assert.equal(typeof md.appendBoundary,'function');
 for(const [previous,next,expected]of [['Prefix **bold','Prefix **bold** and newly streamed suffix',11],['*','**bold**',0],['#','# heading',0],['`co','`code` suffix',2],['[label](https://exa','[label](https://example.com) suffix',5],['```js\ncode','```js\ncode here\n```\n\nsuffix',4],['Plain text','Plain text suffix',10],['Same','Same',4]]){assert.equal(md.appendBoundary(previous,next),expected,JSON.stringify({previous,next}));}
 const nested='[label](https://example.test/'+ '('.repeat(1000);assert.equal(md.appendBoundary(nested,nested+')'.repeat(1000)+') suffix'),5);
 }finally{dom.window.close();}
});
test('Unicode marker content never reenrolls settled prefixes or requires an unbounded sentinel search',async()=>{
 const dom=new JSDOM('',{runScripts:'outside-only'});try{const w=dom.window as any;w.eval(await readFile(new URL('../../app/webui/assets/markdown.js',import.meta.url),'utf8'));const md=w.AugmentMarkdown;
 for(const previous of ['\uE000'.repeat(1000),'\uE0000\uE001 already present','\uE0001\uE001\uE0000\uE001'])assert.equal(md.appendBoundary(previous,previous+' appended'),previous.length,'settled Unicode prefix stays resolved');
 const previous='\uE000'.repeat(63990),current='\uE000'.repeat(200000)+' appended';const start=performance.now();assert.equal(md.appendBoundary(previous,current),previous.length);assert.ok(performance.now()-start<1000,'mapping work must remain bounded on native preview-to-final sizes');
 const collisions=Array.from({length:8},(_,i)=>'\uE000'+i+'\uE001').join('');assert.equal(md.appendBoundary(collisions,collisions+' appended'),collisions.length+' appended'.length,'exhausted marker candidates safely leave final text resolved');
 }finally{dom.window.close();}
});
test('rendered Markdown marker collisions never reenroll settled prefixes',async()=>{
 const dom=new JSDOM('',{runScripts:'outside-only'});try{const w=dom.window as any;w.eval(await readFile(new URL('../../app/webui/assets/markdown.js',import.meta.url),'utf8'));const md=w.AugmentMarkdown;
 for(const delimiters of ['**','*','`']){
  const previous='\uE000'+delimiters+'0'+delimiters+'\uE001';assert.equal(md.appendBoundary(previous,previous+' appended'),3,'formatted marker stays settled: '+delimiters);
  const collisions=Array.from({length:8},(_,i)=>'\uE000'+delimiters+i+delimiters+'\uE001').join('');assert.equal(md.appendBoundary(collisions,collisions+' appended'),24+' appended'.length,'rendered candidate exhaustion safely resolves all text: '+delimiters);
 }
 }finally{dom.window.close();}
});
