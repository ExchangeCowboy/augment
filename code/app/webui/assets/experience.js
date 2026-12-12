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
 // Four machined channels, with a separate cut stone. The metal never takes the dye.
 function stone(canvas){
   if(!logo.naturalWidth)return;
   const g=canvas.getContext('2d');if(!g)return;
   const size=canvas.width, base=rgb(pigment);
   g.clearRect(0,0,size,size);
   const light=canvas.id==='ember';
   if(!light)g.drawImage(logo,0,0,size,size);
   g.save();g.translate(size/2,size/2);g.scale(size/512,size/512);
   const tint=(k)=>'rgb('+base.map(v=>Math.round(k<0?v*(1+k):v+(255-v)*k)).join(',')+')';
   const face=(points,k)=>{
     g.beginPath();for(const [x,y] of points)g.lineTo(x,y);g.closePath();
     g.fillStyle=tint(k);g.fill();
   };
   const n=[0,-65],e=[58,0],s=[0,65],w=[-58,0],a=[-5,-29],b=[26,-6],c=[5,29],d=[-26,6];
   if(light){
     // Draw the light from the cut edges once, at the selected pigment.
     // It has no full-field gradient and never brightens the metal.
     g.shadowColor=pigment;g.shadowBlur=size*.055;face([n,e,s,w],0);
     g.shadowBlur=0;
   }
   face([n,e,s,w],0);face([n,e,b,a],.58);face([n,a,d,w],-.32);
   face([w,d,c,s],.26);face([e,s,c,b],-.47);face([w,n,a],.1);face([s,c,e],-.24);
   face([n,[38,-22],a],.81);face([d,c,b],-.09);
   g.restore();canvas.classList.add('ready');
 }
 logo.onload=()=>document.querySelectorAll('.stone,#incision,#ember').forEach(stone);
 logo.src='/assets/pendant.svg';

 // The loom: two filaments pass through each other, each with its own slow tide.
 // A single moving highlight is carried by the strand, not a pulse or work signal.
 const field=document.querySelector('.field'), silk=field.querySelector('.silk');
 const phase=crypto.getRandomValues(new Uint16Array(4)).map(v=>v%6283);
 const pref=(key,fallback)=>{try{return localStorage.getItem('augment-'+key)??fallback;}catch{return fallback;}};
 function savePref(key,value){try{localStorage.setItem('augment-'+key,value);}catch{}}
 let flowing=pref('flow','on')==='on',frame=0,delay=0,visible=true;
 let tide=0,lastTide=0;
 const dock=$('dock'), depth=$('depth'), currentSilk=$('current'), intaglio=$('intaglio');
 const viewport=$('messages');
 let cx=0,diameter=0;
 // Center on the reading area, even with asymmetric or rearranged tiles.
 // Only geometry changes need a measurement, never the animation loop.
 function align(){
   if(!depth||depth.hidden)return;
   const rect=viewport.getBoundingClientRect(), area=depth.getBoundingClientRect();
   const y=Math.round(rect.top-area.top+rect.height*.5);
   cx=Math.round(rect.left-area.left+rect.width*.5);
   diameter=Math.round(Math.min(660,rect.height*.8,rect.width*.78));
   depth.style.setProperty('--cx',cx+'px');depth.style.setProperty('--cy',y+'px');
   depth.style.setProperty('--cut',diameter+'px');
   currentSilk.style.height=Math.round(Math.min(rect.height,diameter*1.19))+'px';
   schedule();
 }
 function engrave(now){
   frame=0;
   const deep=depth&&!depth.hidden, surface=deep?currentSilk:silk;
   if(document.hidden||(!deep&&!visible))return;
   const w=surface.clientWidth,h=surface.clientHeight;
   if(!w||!h)return;
   // Prefer a CPU-backed bitmap for the low-rate, full-width gradient strokes.
   // Keeping that work off the compositor frees it for text and scrolling.
   const g=surface.getContext('2d',deep?{willReadFrequently:true}:undefined);if(!g)return;
   const limit=lightweight?360000:deep?720000:930000;
   const scale=Math.min(devicePixelRatio,lightweight ? .85 : 1.5,2400/w,Math.sqrt(limit/(w*h)));
   const width=Math.round(w*scale),height=Math.round(h*scale);
   if(surface.width!==width||surface.height!==height){surface.width=width;surface.height=height;}
   g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,width,height);
   const center=deep?cx:w/2;
   g.setTransform(scale,0,0,scale,center*scale,height/2);
   const r=(deep?diameter:Math.min(field.querySelector('.stone').offsetWidth,h))*.5;
   const color=rgb(pigment).map(v=>Math.round(v*.85+38)).join(',');
   // A hidden tab or a pause must not make the currents jump forward.
   if(flowing&&!motion.matches&&lastTide)tide+=Math.min(180,now-lastTide)*.001;
   lastTide=now;
   const {sin,cos,PI}=Math, t=tide;
   for(const side of [-1,1]){
     g.save();g.scale(side,side);
     const length=deep?(side<0?center:w-center)*1.04:w*.51;
     const ink=g.createLinearGradient(r*.35,0,length,0);
     const stops=deep?[[0,0],[.15,.78],[.46,.82],[.82,.7],[1,0]]:[[0,0],[.12,.9],[.48,.6],[.85,.29],[1,0]];
     for(const [at,alpha] of stops)ink.addColorStop(at,`rgba(${color},${alpha})`);
     g.strokeStyle=ink;
     const p=t*.19+phase[side+1]/1000, drift=sin(p*.61)*.7+sin(p*1.21)*.3;
     for(let band=0;band<2;band++){
       const k=band?1:-1,u=p+k*phase[band+1]/1000;
       const lift=k*(.15+.065*sin(u)),span=(.12+.06*cos(.73*u));
       const strands=lightweight?10:deep?18:24;
       for(let i=0;i<=strands;i++){
         const f=i/strands,v=f-.5;
         const twist=sin(PI*f+.48*sin(u*.67)), shimmer=.5+.5*cos(u*1.91-f*5.5);
         const bend=h*(k*.09+v*.55+.035*sin(u+f*3));
         const waist=h*(.085*drift+lift*.36+v*span+.025*k*twist);
         g.beginPath();g.moveTo(r*(.46+.32*twist),r*(v*.91-k*.48));
         g.bezierCurveTo(r*1.15,bend*1.1,length*.27,h*(lift-v*.62+drift*.09),length*.56,waist);
         g.bezierCurveTo(length*.75,waist+(waist-h*(lift-v*.62+drift*.09))*.655,length*.86,bend*.98,length,bend*1.35);
         g.lineWidth=i%8===0?1.05:.72;
         g.globalAlpha=(i%8===0?.55:.22)*(.58+.65*shimmer);g.stroke();
       }
     }
     // A ruler running through letters looks like a strikeout.
     if(deep){g.restore();continue;}
     // The centerline leaves the gem and breaks into engraved divisions.
     g.globalAlpha=.62;g.lineWidth=1;g.beginPath();g.moveTo(r*.76,0);g.lineTo(length,0);g.stroke();
     const step=Math.max(9,Math.min(19,w/90));
     g.beginPath();for(let j=1;r+j*step<length;j++){
       const x=r+j*step,notch=j%6===0?5:1.5;g.moveTo(x,-notch);g.lineTo(x,notch);
     }
     g.globalAlpha=.38;g.stroke();g.restore();
   }
   if(flowing&&!motion.matches)delay=setTimeout(schedule,lightweight?145:deep?96:65);
 }
 function schedule(){clearTimeout(delay);if(!frame&&!document.hidden)frame=requestAnimationFrame(engrave);}
 if(window.ResizeObserver)new ResizeObserver(schedule).observe(field);else addEventListener('resize',schedule);
 if(window.IntersectionObserver)new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;schedule();}).observe(field);
 document.addEventListener('visibilitychange',schedule);motion.addEventListener?.('change',schedule);
 if($('flow')){
   const toggle=$('flow');toggle.setAttribute('aria-pressed',String(flowing));
   toggle.onclick=()=>{flowing=!flowing;savePref('flow',flowing?'on':'off');toggle.setAttribute('aria-pressed',String(flowing));schedule();};
 }
 function tone(hex) {
   if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
   pigment = hex;root.style.setProperty('--orange',hex);
   const color=rgb(hex);
   // A light-cut variant for type and the send key, including old custom colors.
   const luminance = () => color.reduce((n,v,i)=>n+[.2126,.7152,.0722][i]*
       (v<=10?v/3294.6:((v/255+.055)/1.055)**2.4),0);
   while(luminance()<.48)for(let i=0;i<3;i++)color[i]+=(255-color[i])*.09;
   root.style.setProperty('--bright',`rgb(${color.join(',')})`);
   document.querySelectorAll('.stone,#incision,#ember').forEach(stone);schedule();
   if($('thread'))drawThread();
 }
 function present({accent,name}) {
   tone(accent);
   if ($('signature')) set($('signature'),name);
   if ($('message')) $('message').placeholder = 'Message '+name+'…';
 }
 if (!dock) {
   document.addEventListener('change',event=>{if(event.target.name==='skin')tone(event.target.value);});
   return {present};
 }
 const chat = document.querySelector('[data-widget-id="chat"]'), mark=field.querySelector('.stone');
 const seal = $('seal'), inspection=$('inspection'), finder=$('finder'), query=$('query');
 const history=viewport;
 if(window.ResizeObserver){
   const observer=new ResizeObserver(align);
   observer.observe(viewport);observer.observe(dock);observer.observe(depth);
 }else addEventListener('resize',align);
 document.addEventListener('augment-dock-layout',align);
 // Give the caret priority over decorative work on small devices.
 if(lightweight)$('message').addEventListener('input',()=>{
   if(!flowing||motion.matches)return;
   clearTimeout(delay);cancelAnimationFrame(frame);frame=0;delay=setTimeout(schedule,480);
 });
 let pointerFrame=0;
 chat.addEventListener('pointermove',e=>{
   if (!chat.classList.contains('origin') || motion.matches || lightweight || e.pointerType==='touch' || pointerFrame) return;
   pointerFrame=requestAnimationFrame(()=>{
     pointerFrame=0;if(!chat.classList.contains('origin')||motion.matches)return;
     const box=field.getBoundingClientRect();
     if(!box.width||!box.height)return;
     const x=Math.min(1,Math.max(-1,2*(e.clientX-box.left)/box.width-1));
     const y=Math.min(1,Math.max(-1,2*(e.clientY-box.top)/box.height-1));
     mark.style.transform=`perspective(660px) rotateY(${x*13}deg) rotateX(${-y*11}deg) translate(${x*5}px,${y*4}px)`;
     silk.style.transform=`translate(${-x*8}px,${-y*5}px)`;
   });
 },{passive:true});
 chat.addEventListener('pointerleave',()=>{mark.style.transform='';silk.style.transform='';});
 let recession;
 function land(){recession?.cancel();recession=null;}
 motion.addEventListener?.('change',land);addEventListener('resize',land);
 document.addEventListener('augment-dock-before-layout',land);
 function origin(empty,launch=false) {
   if(chat.classList.contains('origin')===empty && depth.hidden===empty)return;
   land();
   const from=launch&&!motion.matches&&!lightweight&&!document.hidden?mark.getBoundingClientRect():null;
   chat.classList.toggle('origin',empty);depth.hidden=empty;
   dock.classList.toggle('recessed',!empty);
   mark.style.transform='';silk.style.transform='';
   if(empty){schedule();return;}
   align();
   if(!from?.width||!intaglio.animate||!diameter)return;
   // Match the opening mark in screen space, then let its reflection sink
   // into the graphite. Keep the entire transition below the live text.
   const to=intaglio.getBoundingClientRect();
   const x=from.left+from.width/2-to.left-to.width/2;
   const y=from.top+from.height/2-to.top-to.height/2;
   const start=`translate(${x}px,${y}px) scale(${from.width/to.width})`;
   recession=intaglio.animate([{transform:start},{transform:'none'}],
     {duration:860,easing:'cubic-bezier(.22,.68,.21,1)'});
   const fade=$('incision').animate([{opacity:1},{opacity:.16,offset:.42},{opacity:getComputedStyle($('incision')).opacity}],
     {duration:700,easing:'ease-out'});
   recession.oncancel=()=>fade.cancel();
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
   // The header already reports other conversations. Only the selected
   // conversation can light this stone; waiting for its owner is not work.
   intaglio.classList.toggle('lit',kind==='work'||kind==='reply'||Object.hasOwn(names,kind));
   seal.dataset.kind=kind;set($('state-name'),labels[kind]||names[kind]);
   $('signal').replaceChildren(glyph(kind));
 }
 let all=[], work={}, current, records=[], lastStamp='', otherStamp='', openSession;
 let pinStamp='';
 function recall(){
   const pins=all.filter(s=>s.pinned&&!s.archived&&s.id!==current);
   const key=JSON.stringify(pins.map(s=>[s.id,s.title,s.busy]));
   if(key===pinStamp)return;
   pinStamp=key;
   const rail=$('recall');rail.hidden=!pins.length;
   rail.replaceChildren(...pins.slice(0,3).map(s=>{
     const dest=button(s.title,()=>openSession(s.id));dest.setAttribute('aria-label','Pinned: '+s.title);
     dest.classList.toggle('active',!!s.busy);return dest;
   }));
   if(pins.length>3)rail.append(button('+'+(pins.length-3),()=>find(false,'Pinned')));
 }
 function others() {
   recall();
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
 // Each division is a real run from the native ledger. The latest prepared view
 // and cumulative provider counters have deliberately different scales and units.
 const scope=$('scope'), budget=$('budget'), plot=$('trace-plot');
 const count=n=>Number.isSafeInteger(n)&&n>=0?n.toLocaleString():'unavailable';
 const pair=row=>`${count(row?.input)} in  /  ${count(row?.output)} out`;
 let sampleStamp='',over=-1;
 function instrument(data){
   const rows=data.samples||[], totals=data.usage?.conversation;
   const stamp=JSON.stringify([data.id,rows,totals,data.usage?.inFlight]);
   if(stamp===sampleStamp)return;
   sampleStamp=stamp;
   const latest=rows.at(-1), known=latest?.compactAt>0&&Number.isSafeInteger(latest.characters);
   const level=known?latest.characters*100/latest.compactAt:null;
   const pct=known?(level>0&&level<1?'<1':Math.floor(level))+'%':'—';
   budget.hidden=!rows.length&&!data.history?.length;
   budget.dataset.known=String(known);
   set($('reading'),known?'CTX '+pct:'Usage');
   for(const id of ['context-scale','charge'])$(id).firstElementChild.style.width=Math.min(100,level||0)+'%';
   set($('capacity'),known?pct+'  /  '+count(latest.characters)+' characters':'Not measured for this run');
   set($('threshold'),known?'Compaction threshold: '+count(latest.compactAt)+' characters.':'A new decision will record context size.');
   set($('sum'),pair(totals)+(data.usage?.inFlight?' · updating':''));
   budget.setAttribute('aria-label',`Conversation usage. Context ${known?pct+' of compaction threshold':'unavailable'}. Tokens: ${pair(totals)}`);
   $('trace').hidden=!rows.length;
   const high=Math.max(1,...rows.map(r=>(r.input||0)+(r.output||0)));
   const label=r=>`Run ${r.turn}  /  ${pair(r)}`;
   function pick(i){
     over=i;set($('trace-detail'),label(rows[i]));
     Array.from(plot.children).forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)));
   }
   // Retain keyboard focus and inspection during a live update.
   const focus=Array.from(plot.children).indexOf(document.activeElement);
   plot.replaceChildren(...rows.map((row,i)=>{
     const key=button('',()=>pick(i));key.setAttribute('aria-label',label(row));
     key.onpointerenter=key.onfocus=()=>pick(i);
     key.onkeydown=e=>{
       if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
         e.preventDefault();plot.children[i+(e.key==='ArrowRight'?1:-1)]?.focus();
       }
     };
     for(const n of [row.output,row.input]){
       const bar=document.createElement('i');bar.style.height=(n||0)*100/high+'%';key.append(bar);
     }
     if(row.input==null||row.output==null)key.className='partial';
     return key;
   }));
   if(rows.length)pick(over>=0&&over<rows.length&&scope.open?over:rows.length-1);
   if(focus>=0)plot.children[focus]?.focus({preventScroll:true});
 }
 budget.onclick=()=>{scope.showModal();plot.lastElementChild?.click();};
 function update(data,id) {
   instrument(data);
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
   budget.hidden=true;sampleStamp='';over=-1;if(scope.open)scope.close();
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
 function find(turns=false,initial='') {
   const messages=[...history.querySelectorAll('article.message')].map((node,i)=>[
     `${i+1} · ${node.classList.contains('user')?'You':'Reply'}`,
     node.querySelector('.message-text')?.textContent || 'Attachment',()=>jump(node)]);
   entries=turns?messages:[
     ['Action','New conversation',()=>$('quick-new').click()],
     ['Action','Inspect activity and token usage',()=>inspect()],
     ['Action','Edit workspace · widgets and Backchatter',()=>$('edit-dock').click()],
     ['Action','Memory Map',()=>$('mem-link').click()],
     ['Action','Appearance and configuration',()=>document.querySelector('.admin-link').click()],
     ...(!budget.hidden?[['Action','Conversation usage and context',()=>budget.click()]]:[]),
     ...all.filter(s=>s.pinned&&!s.archived).map(s=>['Pinned',s.title,()=>openSession(s.id)]),
     ...records.map((entry,i)=>['Activity',entry.name+' · '+entry.status,()=>inspect(i)]).reverse().slice(0,12),
     ...all.filter(s=>!s.pinned||s.archived).map(s=>[s.archived?'Archived':s.busy?'Working':'Chat',s.title,()=>openSession(s.id)]), ...messages];
   query.value=initial;query.placeholder=turns?'Find a message in this conversation':'Find a conversation, turn or action';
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
