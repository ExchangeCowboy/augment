/* Experience experiment. A projection of the WebUI, not another conversation store. */
'use strict';
window.AugmentExperience = (() => {
 const $ = id => document.getElementById(id);
 const root = document.documentElement, page = document.body;
 const motion = matchMedia('(prefers-reduced-motion: reduce)');
 const lightweight = (navigator.hardwareConcurrency || 6) <= 4 || (navigator.deviceMemory || 8) <= 2;
 const button = (text, action) => {
   const node = document.createElement('button');
   node.type = 'button'; node.textContent = text; node.onclick = action;
   return node;
 };
 const set = (node, value) => { if (node.textContent !== value) node.textContent = value; };
 const rgb = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
 let pigment = '#169CAC';
 const logo = new Image();
 // Preserve the stock mark's metal, cuts, alpha and facets. Only amber refracts.
 function stone(canvas) {
   if (!logo.naturalWidth) return;
   const ctx = canvas.getContext('2d', {willReadFrequently:true});
   if (!ctx) return;
   const size = canvas.width, tint = rgb(pigment);
   ctx.clearRect(0,0,size,size); ctx.drawImage(logo,0,0,size,size);
   const image = ctx.getImageData(0,0,size,size), p = image.data;
   for (let i=0;i<p.length;i+=4) {
     const warmth = Math.min(1, Math.max(0,(p[i]-p[i+2]-10)/38));
     if (!warmth || !p[i+3]) continue;
     const high = p[i+1]/255, intensity = p[i]/255;
     for (let k=0;k<3;k++) {
       const light = 44+tint[k]*.88+(245-tint[k])*.83*high*high;
       p[i+k] += (light*intensity-p[i+k])*warmth;
     }
   }
   ctx.putImageData(image,0,0); canvas.classList.add('ready');
 }
 logo.onload = () => document.querySelectorAll('.stone').forEach(stone);
 logo.src = '/assets/logo.png';

 // Two opposing fans of engraved curves. Rasterize only at resize / refraction.
 // The visitor moves the plane beneath the metal, never a full-screen redraw loop.
 const field = document.querySelector('.field'), silk = field.querySelector('.silk');
 function engrave() {
   if (document.hidden || !field.clientWidth || !field.clientHeight) return;
   const g = silk.getContext('2d'); if (!g) return;
   const w = field.clientWidth, h = field.clientHeight;
   const scale = Math.min(devicePixelRatio, lightweight ? 1 : 1.75, 2400/w);
   silk.width = w*scale; silk.height = h*scale;
   g.setTransform(scale,0,0,scale,silk.width/2,silk.height/2);
   const length = w*.54, radius = field.querySelector('.stone').offsetWidth*.5;
   const tone = rgb(pigment).map(v=>Math.round(v*.72+64)).join(',');
   for (const side of [-1,1]) {
     g.save();g.scale(side,side);
     const ink = g.createLinearGradient(radius*.5,0,length,0);
     for (const [at,a] of [[0,0],[.13,.75],[.46,.4],[.82,.19],[1,0]]) ink.addColorStop(at,`rgba(${tone},${a})`);
     g.strokeStyle=ink;
     for (let i=0;i<=60;i++) {
       const t=i/60, arc=Math.sin(Math.PI*t), bend=(t-.5)*h;
       g.beginPath();g.moveTo(radius*.29+arc*radius*.55,-radius*(1.04-t*1.25));
       g.bezierCurveTo(radius*1.35,-radius*.42+bend*.62,length*.29,h*(.38-.51*t),length*.57,-h*.095+arc*h*.19);
       g.bezierCurveTo(length*.76,-h*.21+arc*h*.16,length*.84,bend*.6,length,bend*.88-h*.09);
       g.globalAlpha=i%12===0?.74:.27+.1*arc;g.lineWidth=i%12===0?1:.7;g.stroke();
     }
     // The cut line continues from the four open channels of the pendant.
     g.globalAlpha=.63;g.lineWidth=1;g.beginPath();g.moveTo(radius*.66,0);
     g.lineTo(length,0);g.stroke();g.restore();
   }
 }
 let frame=0;
 function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;engrave();});}
 if(window.ResizeObserver)new ResizeObserver(schedule).observe(field);else addEventListener('resize',schedule);
 document.addEventListener('visibilitychange',schedule);
 function tone(hex) {
   if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
   pigment = hex;root.style.setProperty('--orange',hex);
   const color=rgb(hex);
   // A light-cut variant for type and the send key, including old custom colors.
   const luminance = () => color.reduce((n,v,i)=>n+[.2126,.7152,.0722][i]*
       (v<=10?v/3294.6:((v/255+.055)/1.055)**2.4),0);
   while(luminance()<.48)for(let i=0;i<3;i++)color[i]+=(255-color[i])*.09;
   root.style.setProperty('--bright',`rgb(${color.join(',')})`);
   document.querySelectorAll('.stone').forEach(stone);schedule();
   if($('thread'))drawThread();
 }
 function present({accent,name}) {
   tone(accent);
   if ($('signature')) set($('signature'),name);
   if ($('message')) $('message').placeholder = 'Message '+name+'…';
 }
 if (!$('dock')) {
   document.addEventListener('change',event=>{if(event.target.name==='skin')tone(event.target.value);});
   return {present};
 }
 const chat = document.querySelector('[data-widget-id="chat"]'), mark=field.querySelector('.stone');
 const seal = $('seal'), inspection=$('inspection'), finder=$('finder'), query=$('query');
 const history=$('messages');
 let pointerFrame=0;
 chat.addEventListener('pointermove',e=>{
   if (!chat.classList.contains('origin') || motion.matches || lightweight || e.pointerType==='touch' || pointerFrame) return;
   pointerFrame=requestAnimationFrame(()=>{
     pointerFrame=0;
     const box=field.getBoundingClientRect();
     if(!box.width||!box.height)return;
     const x=Math.min(1,Math.max(-1,2*(e.clientX-box.left)/box.width-1));
     const y=Math.min(1,Math.max(-1,2*(e.clientY-box.top)/box.height-1));
     mark.style.transform=`perspective(660px) rotateY(${x*13}deg) rotateX(${-y*11}deg) translate(${x*5}px,${y*4}px)`;
     silk.style.transform=`translate(${-x*8}px,${-y*5}px)`;
   });
 },{passive:true});
 chat.addEventListener('pointerleave',()=>{mark.style.transform='';silk.style.transform='';});
 let flight;
 function land(){flight?.cancel();flight=null;}
 motion.addEventListener?.('change',land);addEventListener('resize',land);
 document.addEventListener('augment-dock-before-layout',land);
 function origin(empty,launch=false) {
   if (chat.classList.contains('origin')===empty) return;
   land();
   const from=launch&&!motion.matches&&!lightweight&&!document.hidden?mark.getBoundingClientRect():null;
   chat.classList.toggle('origin',empty);
   if (!from?.width) return;
   const target=seal.querySelector('canvas'), to=target.getBoundingClientRect();
   if (!to.width || !target.animate) return;
   // Carry the high resolution surface, not an enlarged thumbnail inside the button.
   const travel=mark.cloneNode(false), ctx=travel.getContext('2d');if(!ctx)return;
   ctx.drawImage(mark,0,0);travel.className='in-flight';travel.setAttribute('aria-hidden','true');
   Object.assign(travel.style,{left:from.left+'px',top:from.top+'px',width:from.width+'px',height:from.height+'px'});
   page.append(travel);
   const dx=to.left+to.width/2-from.left-from.width/2,dy=to.top+to.height/2-from.top-from.height/2;
   const landing=`translate(${dx}px,${dy}px) scale(${to.width/from.width})`;
   const path=flight=travel.animate([{transform:'none'},{transform:landing}],{duration:380,easing:'cubic-bezier(.22,.72,.22,1)'});
   path.onfinish=path.oncancel=()=>{travel.remove();if(path===flight)flight=null;};
 }
 // Each path is an ideogram, not a progress meter. Never classify from a prompt,
 // tool arguments, output or private reasoning. Only the public tool name/status.
 const motifs = {
   idle:'M3 12h6l3-3 3 3h6M9 12l3 3 3-3',
   work:'M3 12l5-5m8 0 5 5-5 5M8 17l-5-5m7 0 2-2 2 2-2 2z',
   recall:'M2 5l7 7-7 7M22 5l-7 7 7 7M12 2v20',
   learn:'M3 8l9-5 9 5-9 5zM3 13l9 5 9-5M3 18l9 5 9-5',
   write:'M4 18L17 5l3 3L7 21H4zM4 4h8M12 20h9',
   research:'M14 14l7 7M15 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0M6 9h6',
   exchange:'M2 8h19l-5-5M22 16H3l5 5',
   tool:'M7 5l-5 7 5 7M17 5l5 7-5 7M15 3L9 21',
   reply:'M3 5h18M3 12h12M3 19h6',wait:'M8 4v16M16 4v16',
   review:'M3 9l9-6 9 6-9 6zM3 15l9 6 9-6',
   stop:'M5 5h14v14H5z',fail:'M12 2L2 20h20zM12 8v5M12 16v.5',
   done:'M3 11l6 7L21 5',offline:'M3 3l18 18M3 12l5-5M16 17l5-5'
 };
 function glyph(kind) {
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
   const path=document.createElementNS(svg.namespaceURI,'path');
   svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
   path.setAttribute('d',motifs[kind]);svg.append(path);return svg;
 }
 function family(name) {
   if (/^(?:created skill:|updated skill:|dream\b|teach-agent|update-(?:user|soul)|skill-management)/i.test(name)) return 'learn';
   if (/^(?:remember|memory|cortex-search|cortex-read|load-skill)\b/i.test(name)) return 'recall';
   if (/^(?:web|search|fetch|browse)\b/i.test(name)) return 'research';
   if (/^(?:edit-file|write-file|cortex-create|cortex-update)\b/i.test(name)) return 'write';
   if (/^(?:a2a|backchatter)\b/i.test(name)) return 'exchange';
   return 'tool';
 }
 const names={learn:'Learning',recall:'Retrieving',research:'Researching',write:'Writing',exchange:'Communicating',tool:'Using a tool'};
 const labels={work:'Working',reply:'Replying',idle:'Activity',done:'Reply received',wait:'Needs you',review:'Reviewing skills',stop:'Stopped',fail:'Failed',offline:'Disconnected'};
 function status(data) {
   if(data.ownerRequired||data.state==='waiting-owner')return 'wait';
   if(data.busy){
     const tool=data.activity?.findLast(e=>e.status==='requested');
     return tool?family(tool.name):data.preview?'reply':'work';
   }
   if(data.error)return data.error.startsWith('Turn interrupted.')?'stop':'fail';
   if(data.backgroundReview)return 'review';
   return data.history?.at(-1)?.role==='assistant'?'done':'idle';
 }
 function signal(kind) {
   if(seal.dataset.kind===kind)return;
   seal.dataset.kind=kind;set($('state-name'),labels[kind]||names[kind]);
   $('signal').replaceChildren(glyph(kind));
 }
 let all=[], work={}, current, records=[], lastStamp='', otherStamp='', openSession;
 function others() {
   const busy=all.filter(s=>s.busy&&s.id!==current);
   const count=work.backgroundReviews||0;
   const unread=[...$('sessions').querySelectorAll('button.unseen')].map(b=>({id:b.dataset.sessionId,title:b.firstChild?.textContent||b.title}));
   const summary=[unread.length?unread.length+' unread':'',busy.length?busy.length+' other active':'',count?count+' skill review'+(count>1?'s':''):''].filter(Boolean).join(' · ');
   const key=JSON.stringify([summary,unread.map(b=>[b.id,b.title]),busy.map(s=>[s.id,s.title])]);
   if(otherStamp===key)return;
   otherStamp=key;$('parallel').hidden=!summary;set($('parallel'),summary);
   $('work-other').replaceChildren(...unread.map(b=>button('Unread · '+b.title,()=>{inspection.close();openSession(b.id);})),...busy.map(s=>button('Working · '+s.title,()=>{inspection.close();openSession(s.id);})));
 }
 function inspect(index) {
   if (!inspection.open) inspection.showModal();
   window.AugmentWidgets.activity($('receipts'),records,current);
   if (typeof index==='number') {
     const row=$('receipts').querySelectorAll('details')[records.length-1-index];
     if(row){row.open=true;row.querySelector('summary').focus();row.scrollIntoView({block:'nearest'});}
   }
 }
 seal.onclick=$('parallel').onclick=()=>inspect();
 function update(data,id) {
   current=id;records=data.activity||[];others();
   origin(!data.history.length && !data.busy && !history.querySelector('article'));
   const kind=status(data);signal(kind);
   const stamp=JSON.stringify([id,records.slice(-9).map(e=>[e.id,e.name,e.status]),records.length]);
   if(lastStamp!==stamp){
     lastStamp=stamp;
     $('imprint').replaceChildren(...records.slice(-9).map((e,i,a)=>{
       const n=records.length-a.length+i, type=family(e.name);
       const key=button('',()=>inspect(n));key.title=`${e.name} · ${e.status}`;
       key.setAttribute('aria-label',key.title); key.dataset.status=e.status;
       key.append(glyph(type));return key;
     }));
   }
   set($('work-summary'),[data.title,labels[kind]||names[kind],records.length+' tool or skill records'].join(' · '));
   if (inspection.open) inspect();
   indexTurns();
 }
 function disconnected() {
   signal('offline');all=[];work={};others();set($('work-summary'),'Disconnected · last received records');
 }
 function reset(){
   land();cancelPreview();turns=[];thread.hidden=true;reading=-1;$('turn-index').hidden=true;
   signal('idle');$('imprint').replaceChildren();lastStamp='';records=[];
   set($('work-summary'),'Loading conversation…');$('receipts').replaceChildren();
 }
 // Find offers the same verbs and data whether or not their widgets are docked.
 let entries=[];
 // A vertical thread of paired cuts: one per exchange, not per screen of text.
 // Previewing doesn't move the reader. Only release or Enter commits the jump.
 const thread=$('thread'), etching=thread.querySelector('canvas'), tip=$('thread-tip');
 let turns=[], hovered=-1, reading=-1, drag=null, scrollFrame=0;
 function fraction(i){return (i+.5)/turns.length;}
 function label(i){
   const text=turns[i].querySelector('.message-text')?.textContent || 'Attachment';
   return `${i+1} / ${turns.length} · ${text.slice(0,124).replace(/\s+/g,' ')}${text.length>124?'…':''}`;
 }
 function point(i,preview){
   if(!turns.length || thread.hidden)return;
   thread.style.setProperty('--at',(100*fraction(i))+'%');
   thread.setAttribute('aria-valuenow',String(i+1));
   thread.setAttribute('aria-valuetext',label(i));
   tip.hidden=!preview;
   if(preview)set(tip,label(i));
 }
 function cancelPreview(){
   const id=drag;drag=null;hovered=-1;tip.hidden=true;
   if(id!==null && thread.hasPointerCapture(id))thread.releasePointerCapture(id);
   if(reading>=0)point(reading,false);
 }
 function syncThread(){
   scrollFrame=0;
   if(thread.hidden||!turns.length||!thread.clientHeight)return;
   const edge=history.getBoundingClientRect().top+Math.min(96,history.clientHeight*.25);
   let lo=0,hi=turns.length;
   while(lo<hi){
     const i=(lo+hi)>>1;
     if(turns[i].getBoundingClientRect().top<=edge)lo=i+1;else hi=i;
   }
   const next=history.scrollTop+history.clientHeight>=history.scrollHeight-2 ? turns.length-1 : Math.max(0,lo-1);
   if(next===reading)return;
   reading=next;if(hovered<0)point(next,false);
 }
 function track(){if(!thread.hidden&&!scrollFrame)scrollFrame=requestAnimationFrame(syncThread);}
 function drawThread(){
   const h=thread.clientHeight;
   if(!h||thread.hidden||!turns.length)return;
   const ctx=etching.getContext('2d');if(!ctx)return;
   const dpr=Math.min(2,devicePixelRatio||1);
   etching.width=32*dpr;etching.height=h*dpr;ctx.scale(dpr,dpr);
   ctx.strokeStyle=getComputedStyle(thread).color;ctx.lineWidth=1;
   // Bound the number of strokes even with thousands of turns. Every turn
   // remains reachable by arrow keys or from the searchable turn count.
   const step=Math.max(1,Math.ceil(turns.length*5/h));
   ctx.beginPath();
   for(let i=0;i<turns.length;i+=step){
     const y=Math.round(h*fraction(i))+.5,cut=i%(step*5)===0?11:7;
     ctx.moveTo(16-cut,y-1);ctx.lineTo(14,y-1);ctx.lineTo(16,y+1);ctx.lineTo(18,y-1);ctx.lineTo(16+cut,y-1);
   }
   ctx.stroke();track();
 }
 function indexTurns(){
   const list=[...history.querySelectorAll('article.message.user')];
   if(list.length===turns.length&&list[0]===turns[0]&&list.at(-1)===turns.at(-1)){track();return;}
   cancelPreview();reading=-1;turns=list;thread.hidden=list.length<2;
   thread.setAttribute('aria-valuemax',String(Math.max(1,list.length)));
   if(!thread.hidden){point(0,false);drawThread();}
   $('turn-index').hidden=!list.length;
   set($('turn-index'),list.length+(list.length===1?' turn':' turns'));
 }
 function previewAt(e){
   const box=thread.getBoundingClientRect();
   const i=Math.min(turns.length-1,Math.max(0,Math.floor((e.clientY-box.top)*turns.length/box.height)));
   if(hovered!==i){hovered=i;point(i,true);}
 }
 function commitTurn(){
   const i=hovered;if(i<0)return;
   cancelPreview();jump(turns[i],true);track();
 }
 thread.addEventListener('pointerdown',e=>{
   if(e.button!==0||!e.isPrimary)return;
   drag=e.pointerId;thread.setPointerCapture(drag);previewAt(e);
 });
 thread.addEventListener('pointermove',e=>{if(e.isPrimary&&(drag!==null||e.pointerType!=='touch'))previewAt(e);});
 thread.addEventListener('pointerleave',()=>{if(drag===null)cancelPreview();});
 thread.addEventListener('pointerup',e=>{if(e.pointerId===drag)commitTurn();});
 thread.addEventListener('lostpointercapture',cancelPreview);
 thread.addEventListener('blur',cancelPreview);
 thread.addEventListener('keydown',e=>{
   const i=hovered>=0?hovered:Math.max(0,reading);
   const moves={ArrowUp:i-1,ArrowLeft:i-1,ArrowDown:i+1,ArrowRight:i+1,Home:0,End:turns.length-1,PageUp:i-5,PageDown:i+5};
   if(Object.hasOwn(moves,e.key)){
     hovered=Math.max(0,Math.min(turns.length-1,moves[e.key]));point(hovered,true);
   }else if(e.key==='Escape')cancelPreview();
   else if(e.key==='Enter'||e.key===' ')commitTurn();else return;
   e.preventDefault();
 });
 history.addEventListener('scroll',track,{passive:true});
 if(window.ResizeObserver)new ResizeObserver(drawThread).observe(thread);
 function jump(node,keepFocus=false) {
   if(!node.isConnected)return;
   history.dispatchEvent(new Event('pointerdown'));
   if(!keepFocus)history.focus({preventScroll:true});
   node.scrollIntoView({block:'start',behavior:'instant'});
   if(!motion.matches)node.animate?.([{background:'var(--wash)'},{background:'transparent'}],{duration:620});
 }
 function results(){
   const text=query.value.toLocaleLowerCase().trim(), out=$('matches');
   const found=entries.filter(([category,title])=>(category+' '+title).toLocaleLowerCase().includes(text));
   out.replaceChildren(...found.slice(0,100).map(([category,title,fn])=>{
     const item=button('',()=>{finder.close();fn();});
     const tag=document.createElement('small'), label=document.createElement('span');
     tag.textContent=category;
     const start=text?Math.max(0,title.toLocaleLowerCase().indexOf(text)-36):0;
     label.textContent=(start?'…':'')+title.slice(start,start+210)+(title.length>start+210?'…':'');
     item.append(tag,label);return item;
   }));
   if(!found.length)out.textContent='No matches. Try a conversation title or a word in this chat.';
   if(found.length>100)out.append('Showing 100 results. Type to narrow your search.');
   out.scrollTop=0;
 }
 function find(turns=false) {
   const messages=[...history.querySelectorAll('article.message')].map((node,i)=>[
     `${i+1} · ${node.classList.contains('user')?'You':'Reply'}`,
     node.querySelector('.message-text')?.textContent || 'Attachment',()=>jump(node)]);
   entries=turns?messages:[
     ['Action','New conversation',()=>$('quick-new').click()],
     ['Action','Inspect activity and token usage',()=>inspect()],
     ['Action','Edit workspace · widgets and Backchatter',()=>$('edit-dock').click()],
     ['Action','Memory Map',()=>$('mem-link').click()],
     ['Action','Appearance and configuration',()=>document.querySelector('.admin-link').click()],
     ...all.map(s=>[s.archived?'Archived':s.busy?'Working':'Chat',s.title,()=>openSession(s.id)]), ...messages];
   query.value='';query.placeholder=turns?'Find a message in this conversation':'Find a conversation, turn or action';
   results();finder.showModal();query.focus();
 }
 $('navigate').onclick=()=>find();$('turn-index').onclick=()=>find(true);query.oninput=results;
 if(/Mac/.test(navigator.platform))set($('navigate').querySelector('kbd'),'⌘ K');
 document.addEventListener('keydown',e=>{
   if(e.isComposing||e.defaultPrevented)return;
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')){e.preventDefault();find();}
   if(!finder.open)return;
   const list=[...$('matches').children],i=list.indexOf(e.target);
   if(e.key==='Enter'&&e.target===query){e.preventDefault();list[0]?.click();}
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){
     e.preventDefault();(list[i+(e.key==='ArrowDown'?1:-1)]||query).focus();
   }
 });
 finder.onclose=()=>{entries=[];$('matches').replaceChildren();};
 for(const close of document.querySelectorAll('[data-close]'))close.onclick=()=>close.closest('dialog').close();
 for(const dialog of [finder,inspection])dialog.addEventListener('click',e=>{
   const r=dialog.getBoundingClientRect();if(e.target===dialog&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))dialog.close();
 });
 const make=$('new-session');$('quick-new').onclick=()=>make.click();
 return {present,update,disconnected,reset,signal,origin,
   sessions(list,meta,id,select){all=list;work=meta||{};current=id;openSession=select;others();}};
})();
