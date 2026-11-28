import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ConsoleDock} from '../../app/console-dock.ts';
import {ConsoleInput} from '../../app/console-input.ts';

test('long retained output, preview growth and replacement preserve reading; latest follows again',()=>{
 let rows=24,columns=80,output='';
 const d=new ConsoleDock(s=>output+=s,()=>({rows,columns}),()=>'',()=>false);
 assert.match(output,/\x1b\[\?1000l\x1b\[\?1006l/);
 d.print(Array.from({length:300},(_,i)=>`line-${i}`).join('\n')+'\n');
 d.setInput('draft 漢字',8);d.page(1);
 const top=d.rendered.get(1);output='';
 d.showPreview('first preview\n'.repeat(40));assert.equal(d.rendered.get(1),top);
 d.showPreview('replaced preview\n'.repeat(60));assert.equal(d.rendered.get(1),top);
 d.showPreview('');d.print('committed output\n');assert.equal(d.rendered.get(1),top);
 rows=18;columns=45;d.resize();assert.equal(d.rendered.get(1),top);
 rows=3;columns=12;d.resize();assert.equal(d.active,true);d.print('during tiny resize\n');
 rows=24;columns=80;d.resize();assert.equal(d.rendered.get(1),top);
 assert.equal(d.input,'draft 漢字');
 d.scroll(Infinity);assert.equal(d.rendered.get(1),'line-0');
 d.scroll(-Infinity);assert.equal(d.offset,0);d.print('latest output\n');
 assert.ok([...d.rendered.values()].includes('latest output'));
 d.close();assert.match(output,/\x1b\[\?1000l\x1b\[\?1006l/);
});
test('logical long lines reflow at new widths; incomplete print chunks are not discarded',()=>{
 let columns=80;const d=new ConsoleDock(()=>{},()=>({rows:24,columns}),()=>'',()=>false);
 d.print('first chunk');d.print(' second chunk\n');assert.equal(d.history[0],'first chunk second chunk');
 d.print('wide '+ 'abc '.repeat(100)+'\n');const large=[...d.rendered.values()].join('');
 columns=40;d.resize();assert.ok([...d.rendered.values()].filter(Boolean).length>7);assert.ok([...d.rendered.values()].every(s=>s.length<40));
 columns=120;d.resize();assert.ok([...d.rendered.values()].some(s=>s.length>80));d.close();
});
test('split page/latest and wheel reports are intercepted even with paused readline output',async()=>{
 const events:string[]=[];const i=new ConsoleInput(d=>events.push(`wheel:${d}`),a=>events.push(a));
 let draft='';i.on('data',b=>draft+=b);i.pause();
 i.write('abc');i.write('\x1b[');i.write('5~');i.write('\x1b[6~\x1b[1;5F');i.write('\x1b[<64;2;3M');
 assert.deepEqual(events,['up','down','latest','wheel:1']);
 i.resume();await new Promise(r=>setImmediate(r));assert.equal(draft,'abc');i.destroy();
});
