'use strict';
const retainedElements=new Map([...document.querySelectorAll('[id]')].map(el=>[el.id,el]));
const $=id=>document.getElementById(id)||retainedElements.get(id);
async function api(path,body,method='POST'){const response=await fetch(path,body===undefined?{cache:'no-store'}:{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(response.status===401)throw Error('Sign in required. Open sign-in in another tab; unsaved edits are retained here.');const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error||'Request failed'),{status:response.status});return value;}
const logout=document.getElementById('logout');if(logout)logout.onclick=async()=>{try{await api('/api/logout',{});localStorage.removeItem('augment-web-session');location.replace('/login');}catch(error){logout.textContent=error.message;}};

let presentation=null;
function applyPresentation(value){presentation=value;window.AugmentExperience?.present(value);document.documentElement.style.setProperty('--orange',value.accent);const name=document.querySelector('.wordmark');if(name)name.textContent=value.name;}
api('/api/presentation').then(value=>{applyPresentation(value);if($('agent-name')&&document.body.dataset.page!=='admin'){$('agent-name').value=value.agentName;const skins=[...value.skins];if(!skins.some(s=>('#'+s.hex).toLowerCase()===value.accent.toLowerCase()))skins.push({name:'Saved custom color (unchanged)',hex:value.accent.slice(1)});for(const skin of skins){const label=document.createElement('label'),input=document.createElement('input'),swatch=document.createElement('span');input.type='radio';input.name='skin';input.value='#'+skin.hex;input.checked=input.value.toLowerCase()===value.accent.toLowerCase();swatch.className='skin-swatch';swatch.style.backgroundColor=input.value;swatch.setAttribute('aria-hidden','true');label.append(input,swatch,document.createTextNode(skin.name));$('skin-preset').append(label);}}}).catch(e=>{if($('admin-error'))$('admin-error').textContent=e.message;});

if(document.body.dataset.page==='admin'){

 for(const button of document.querySelectorAll('[data-section]'))button.onclick=()=>{for(const section of document.querySelectorAll('[data-admin]'))section.hidden=section.dataset.admin!==button.dataset.section;for(const item of document.querySelectorAll('[data-section]')){if(item===button)item.setAttribute('aria-current','page');else item.removeAttribute('aria-current');}document.querySelector('.admin-scroll').scrollTop=0;};
 api('/api/admin').then(data=>{for(const [key,value]of Object.entries(data)){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=key;dd.textContent=value===null?'Default':String(value);$('admin-status').append(dt,dd);}}).catch(error=>$('admin-error').textContent=error.message);
}else{
 const privateEntry=window.AugmentPrivateEntry.init(api);
 let connected=true,activityEpoch=0,lastRuntime;let uploading=0;let selected=null,revision='',refreshing=false,creating=false,pending=false,firstHistory=true,optimistic=null,draftTimer;const stopping=new Set(),positions=new Map(),drafts=new Map(),submissionErrors=new Map(),observedSessions=new Set(),messageNodes=new Map();
 // Reading position belongs to this browser tab and conversation, not shared
 // agent configuration. Admin is a full navigation, so an in-memory Map loses it.
 try{for(const [id,p]of JSON.parse(sessionStorage.getItem('augment-reading-positions')||'[]'))if(typeof id==='string'&&Number.isFinite(p?.top)&&p.top>=0&&typeof p.following==='boolean')positions.set(id,p);}catch{}
 let restoring=false,restoreFrame=0;
 const persistPositions=()=>{try{sessionStorage.setItem('augment-reading-positions',JSON.stringify([...positions].slice(-256)));}catch{}};
 function capturePosition(){if(!selected||!revision||restoring)return;const box=$('messages');positions.set(selected,{top:box.scrollTop,following:box.scrollHeight-box.scrollTop-box.clientHeight<100});persistPositions();}
 function restorePosition(){const id=selected,p=positions.get(id);if(!id||!p)return;cancelAnimationFrame(restoreFrame);restoring=true;const apply=()=>{if(selected!==id)return;const box=$('messages'),behavior=box.style.scrollBehavior;box.style.scrollBehavior='auto';box.scrollTop=p.following?box.scrollHeight:p.top;box.style.scrollBehavior=behavior;$('jump-latest').hidden=p.following;};apply();restoreFrame=requestAnimationFrame(()=>{apply();restoreFrame=requestAnimationFrame(()=>{apply();restoring=false;});});}
 addEventListener('pagehide',capturePosition);
 // A resize has already changed CSS geometry before dock rendering starts.
 // Preserve recorded user intent; never infer follow state from that transient box.
 document.addEventListener('augment-dock-before-layout',()=>{if(selected&&positions.has(selected))restoring=true;});
 document.addEventListener('augment-dock-layout',restorePosition);
 // User intent wins over queued layout restoration.
 for(const event of ['wheel','touchstart','pointerdown','keydown'])$('messages').addEventListener(event,()=>{cancelAnimationFrame(restoreFrame);restoring=false;},{passive:true});
 if(window.ResizeObserver)new ResizeObserver(()=>restorePosition()).observe($('messages'));
 document.fonts?.ready.then(()=>restorePosition());
 const chatError=(id,e)=>{submissionErrors.set(id,e.message);if(id===selected)error(e.message);};
 const error=message=>{$('error').textContent=message||'';$('error').hidden=!message;};
 let menuSession=null,menuOrigin=null;
 const agentToggle=$('agent-menu-toggle'),agentMenu=$('agent-menu'),conversationMenu=$('conversation-menu'),dialog=$('rename-dialog');
 function closeMenu(restore=false){conversationMenu.hidden=true;$('conversation-actions').setAttribute('aria-expanded','false');if(restore&&menuOrigin?.isConnected)menuOrigin.focus();}
 function openMenu(session,origin,x,y){menuSession=session;menuOrigin=origin;const rect=origin.getBoundingClientRect();conversationMenu.hidden=false;
  $('pin-conversation').hidden=!!session.archived;
  $('pin-conversation').textContent=session.pinned?'Unpin':'Pin';$('archive-conversation').textContent=session.archived?'Unarchive':'Archive';conversationMenu.style.left=Math.max(8,Math.min(x??rect.left,innerWidth-conversationMenu.offsetWidth-8))+'px';conversationMenu.style.top=Math.max(8,Math.min(y??rect.bottom,innerHeight-conversationMenu.offsetHeight-8))+'px';$('conversation-actions').setAttribute('aria-expanded','true');$('rename-conversation').focus();}
 agentToggle.onclick=async()=>{const open=agentMenu.hidden;agentMenu.hidden=!open;agentToggle.setAttribute('aria-expanded',String(open));if(open){try{const self=await api('/api/self');let item=agentMenu.firstElementChild;if(!item||item.textContent!==(self.name||self.id)+' · This agent'){item=document.createElement('button');item.role='menuitem';item.textContent=(self.name||self.id)+' · This agent';item.onclick=()=>{agentMenu.hidden=true;agentToggle.setAttribute('aria-expanded','false');agentToggle.focus();};agentMenu.replaceChildren(item);}if(!agentMenu.hidden)item.focus();}catch(e){error(e.message);agentMenu.hidden=true;agentToggle.setAttribute('aria-expanded','false');}}};
 agentToggle.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();agentToggle.click();}};
 for(const menu of [agentMenu,conversationMenu])menu.onkeydown=event=>{if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const items=[...menu.querySelectorAll('[role=menuitem]:not([hidden])')],at=items.indexOf(document.activeElement);items[event.key==='Home'?0:event.key==='End'?items.length-1:(at+(event.key==='ArrowUp'?-1:1)+items.length)%items.length]?.focus();}};
 document.addEventListener('keydown',event=>{if(event.key==='Escape'){if(!conversationMenu.hidden){event.preventDefault();closeMenu(true);}if(!agentMenu.hidden){agentMenu.hidden=true;agentToggle.setAttribute('aria-expanded','false');agentToggle.focus();}}if(event.key==='Tab'){closeMenu();agentMenu.hidden=true;agentToggle.setAttribute('aria-expanded','false');}});
 document.addEventListener('pointerdown',event=>{if(!conversationMenu.contains(event.target)&&event.target!==$('conversation-actions'))closeMenu();if(!agentMenu.contains(event.target)&&!agentToggle.contains(event.target)){agentMenu.hidden=true;agentToggle.setAttribute('aria-expanded','false');}});
 $('conversation-actions').onclick=async()=>{if(!conversationMenu.hidden){closeMenu(true);return;}const id=selected;if(!id)return;try{const data=await api('/api/sessions/'+id);if(id===selected)openMenu(data,$('conversation-actions'));}catch(e){error(e.message);}};
 $('rename-conversation').onclick=()=>{closeMenu();$('rename-title').value=menuSession.title;$('rename-error').textContent='';dialog.showModal();$('rename-title').focus();$('rename-title').select();};
 const closeRename=()=>{dialog.close();if(menuOrigin?.isConnected)menuOrigin.focus();else $('conversation-actions').focus();};
 $('rename-cancel').onclick=closeRename;dialog.addEventListener('cancel',event=>{event.preventDefault();closeRename();});
 $('rename-form').onsubmit=async event=>{event.preventDefault();const id=menuSession.id,title=$('rename-title').value;$('rename-save').disabled=true;try{await api('/api/sessions/'+id+'/metadata',{revision:menuSession.revision??0,title});closeRename();await refresh();}catch(e){$('rename-error').textContent=e.message;}finally{$('rename-save').disabled=false;}};
 const pinning=new Set();
 async function togglePin(target){
  if(!target||target.archived||pinning.has(target.id))return;
  pinning.add(target.id);
  try{
   await api('/api/sessions/'+target.id+'/metadata',{revision:target.revision??0,pinned:!target.pinned});
   activityEpoch++;await refresh();
  }catch(e){error(e.message);}finally{pinning.delete(target.id);}
 }
 $('pin-conversation').onclick=()=>{closeMenu(true);void togglePin(menuSession);};
 $('archive-conversation').onclick=async()=>{const target=menuSession;closeMenu();try{await api('/api/sessions/'+target.id+'/metadata',{revision:target.revision??0,archived:!target.archived});activityEpoch++;await refresh();}catch(e){error(e.message);}};
 let dock=null;window.AugmentDock.init(api).then(value=>{dock=value;revision='';refresh();});
 function panel(){dock?.fold?.();}
 function grow(){const box=$('message');box.style.height='auto';box.style.height=Math.min(150,Math.max(56,box.scrollHeight))+'px';}
 async function restoreDraft(id){let d=drafts.get(id);if(!d){d=await api('/api/sessions/'+id+'/draft');d.dirty=false;drafts.set(id,d);}if(id!==selected)return;$('message').value=d.text;$('message').disabled=false;renderDraftImages();grow();if(document.activeElement===document.body&&innerWidth>=900)$('message').focus({preventScroll:true});}
 async function saveDraft(id=selected){const d=drafts.get(id);if(!d||!d.dirty)return;if(d.saving){await d.saving;if(d.dirty)return saveDraft(id);return;}
  const text=d.text,images=(d.images||[]).map(i=>i.id),version=d.revision;d.saving=api('/api/sessions/'+id+'/draft',{revision:version,text,images}).then(next=>{d.revision=next.revision;if(d.text===text&&JSON.stringify((d.images||[]).map(i=>i.id))===JSON.stringify(images))d.dirty=false;}).finally(()=>{d.saving=null;});await d.saving;
 }
 function captureDraft(){if(!selected||$('message').disabled)return;const d=drafts.get(selected);if(!d)return;d.text=$('message').value;d.dirty=true;clearTimeout(draftTimer);const id=selected;draftTimer=setTimeout(()=>saveDraft(id).catch(e=>chatError(id,e)),250);grow();}
 $('message').oninput=captureDraft;
 const mediaUrl=(chat,id)=>'/api/sessions/'+chat+'/media/'+id;
 function mediaCard(file,chat,remove){const card=document.createElement('div');card.className='media-card';if(file.mime.startsWith('image/')){const button=document.createElement('button'),img=document.createElement('img');button.type='button';button.className='image-open';img.src=mediaUrl(chat,file.id);img.alt=file.name;img.width=file.width;img.height=file.height;img.onload=()=>{const anchor=positions.get(selected);if(chat===selected&&anchor?.following)$('messages').scrollTop=$('messages').scrollHeight;};button.append(img);button.onclick=()=>{$('image-full').src=img.src;$('image-viewer').showModal();};card.append(button);}const name=document.createElement('span');name.textContent=file.name;card.append(name);if(remove){const button=document.createElement('button');button.type='button';button.className='image-remove';button.textContent='×';button.setAttribute('aria-label','Remove '+file.name);button.onclick=remove;card.append(button);}else{const link=document.createElement('a');link.href=mediaUrl(chat,file.id)+'?download=1';link.download=file.name;link.textContent='Download';card.append(link);}return card;}
 $('image-close').onclick=()=>{$('image-viewer').close();$('image-full').removeAttribute('src');};
 function renderDraftImages(){const id=selected,d=drafts.get(id);$('draft-images').replaceChildren();for(const file of d?.images||[])$('draft-images').append(mediaCard(file,id,async()=>{d.images=d.images.filter(i=>i.id!==file.id);d.dirty=true;renderDraftImages();try{await saveDraft(id);}catch(e){error(e.message);}}));}
 async function attach(files){const id=selected,d=drafts.get(id);if(!id||!d||$('message').disabled||pending||uploading)return;uploading++;$('send').disabled=true;$('attach-image').disabled=true;try{await saveDraft(id);for(const file of files){if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size<1||file.size>8388608)throw Error('Use PNG, JPEG or WebP up to 8 MiB');if((d.images||[]).length>=4)throw Error('At most four images per message');const form=new FormData();form.append('image',file);const response=await fetch('/api/sessions/'+id+'/uploads',{method:'POST',body:form});const value=await response.json();if(!response.ok)throw Error(value.error||'Image upload failed');d.images??=[];d.images.push(value);d.dirty=true;if(id===selected)renderDraftImages();await saveDraft(id);}}catch(e){chatError(id,e);}finally{uploading--;if(id===selected){$('attach-image').disabled=false;$('send').disabled=false;}}}
 $('attach-image').onclick=()=>$('image-picker').click();$('image-picker').onchange=()=>{const files=[...$('image-picker').files];$('image-picker').value='';attach(files);};
 $('message').addEventListener('paste',e=>{const files=[...(e.clipboardData?.files||[])];if(files.length){e.preventDefault();attach(files);}});
 $('composer').addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault();});$('composer').addEventListener('drop',e=>{if(e.dataTransfer?.files.length){e.preventDefault();attach([...e.dataTransfer.files]);}});
 $('delete-conversation').onclick=async()=>{const id=menuSession.id;closeMenu();try{await saveDraft(id);const target=await api('/api/sessions/'+id),draft=await api('/api/sessions/'+id+'/draft');if(!confirm('Permanently delete “'+target.title+'”, its history, source-backed memory and attached files? Native memory deletion may undo managed identity proposals and clears pending Dream work. External copies and learned skills are not removed. This cannot be undone.'))return;await api('/api/sessions/'+target.id,{confirm:target.id,revision:target.revision??0,draftRevision:draft.revision},'DELETE');drafts.delete(target.id);positions.delete(target.id);if(selected===target.id){selected=null;localStorage.removeItem('augment-web-session');$('message').value='';$('message').disabled=true;$('draft-images').replaceChildren();}revision='';await refresh();}catch(e){chatError(id,e);}};
 addEventListener('beforeunload',e=>{if([...drafts.values()].some(d=>d.dirty)){e.preventDefault();e.returnValue='';}});
 document.querySelector('a.admin-link').addEventListener('click',async e=>{e.preventDefault();try{capturePosition();await saveDraft();location.href='/admin';}catch(e){error(e.message);}});
 function switchTo(id){if(selected===id)return;window.AugmentExperience?.reset();privateEntry.close();activityEpoch++;if(selected){positions.set(selected,{top:$('messages').scrollTop,following:$('messages').scrollHeight-$('messages').scrollTop-$('messages').clientHeight<100});void saveDraft(selected).catch(e=>error(e.message));}selected=id;renderUsage(null);if(!positions.has(id))positions.set(id,{top:0,following:true});localStorage.setItem('augment-web-session',id);$('message').disabled=true;$('message').value='';$('draft-images').replaceChildren();$('send').disabled=true;revision='';error('');restoreDraft(id).catch(e=>error(e.message));if(matchMedia('(max-width:899px)').matches)panel();refresh();}
 $('session-search').oninput=()=>{document.dispatchEvent(new Event('augment-memory-search'));refresh();};$('show-archived').onchange=()=>{activityEpoch++;void refresh();};
 $('jump-latest').onclick=()=>{positions.set(selected,{top:$('messages').scrollHeight,following:true});restorePosition();persistPositions();};
 $('messages').addEventListener('scroll',()=>{capturePosition();if(positions.get(selected)?.following)$('jump-latest').hidden=true;});
 async function create(){if(creating)return;creating=true;$('new-session').disabled=true;try{const result=await api('/api/sessions',{title:'New conversation'});switchTo(result.id);}catch(e){error(e.message);}finally{creating=false;$('new-session').disabled=false;}}
 $('new-session').onclick=create;
 function renderUsage(value){const count=n=>Number.isSafeInteger(n)&&n>=0?n.toLocaleString():'unavailable';$('usage-last').textContent='Last turn · input '+count(value?.lastTurn?.input)+' · output '+count(value?.lastTurn?.output);$('usage-total').textContent='Conversation · input '+count(value?.conversation?.input)+' · output '+count(value?.conversation?.output)+(value?.inFlight?' · updating':'');$('usage-cached').textContent='Cached input · last turn '+count(value?.lastTurn?.cachedInput)+' · conversation '+count(value?.conversation?.cachedInput);}
 function renderTurnState(data){
  if(data.runtime)lastRuntime=data.runtime;
  data={...data,runtime:data.runtime??lastRuntime,state:data.state??(data.ownerRequired?'waiting-owner':undefined)};
  $('send').disabled=(data.runtime&&data.runtime.state!=='ready')||pending||uploading>0||$('message').disabled;$('attach-image').disabled=pending||uploading>0||$('message').disabled;$('send').hidden=false;$('interrupt').hidden=!data.busy;
  if(!data.busy)stopping.delete(selected);$('interrupt').disabled=stopping.has(selected);$('turn-status').textContent=data.runtime?.state==='reloading'?'Reloading · waiting for admitted work':data.runtime?.state==='failed'?'Reload failed':data.runtime?.state==='pending'?'Saved settings changed · Apply in Admin':data.busy?(stopping.has(selected)?'Stopping…':'Working'):data.state==='waiting-owner'?'Waiting for owner · private action required':data.backgroundReview?'Reviewing skills':data.error?(data.error.startsWith('Turn interrupted.')?'Stopped':'Failed'):' ';
 }
 const snapshots=new WeakMap();
 function render(data){
  renderUsage(data.usage);
  $('conversation-title').textContent=data.title;
  $('conversation-created').dateTime=data.created;$('conversation-created').textContent='Created '+new Date(data.created).toLocaleString();
  $('current-tool').hidden=true; // Tool progress belongs to Activity, not conversation chrome.
  renderTurnState(data);
  error(submissionErrors.get(selected)||data.ownerAction||data.runtime?.error||data.error);

  const entries=[...data.history];if(typeof data.preview==='string'&&data.preview)entries.push({role:'assistant',content:data.preview,preview:true});
  const stamp=selected+JSON.stringify(entries.filter(entry=>{
   if(entry.role==='tool'||entry.content==='[Structured tool invocation omitted for privacy.]'||entry.content==='[Tool payload omitted for privacy.]')return false;
   if(entry.role==='assistant')try{if(JSON.parse(entry.content)?.kind==='tool')return false;}catch{}
   return true;
  }));
  if(stamp!==revision){const box=$('messages'),anchor=positions.get(selected),atBottom=anchor?anchor.following:box.scrollHeight-box.scrollTop-box.clientHeight<100,top=anchor?.top??box.scrollTop;
   // Keep the unchanged prefix attached. Re-parenting the entire chat on every
   // preview used to lose selections, code scroll offsets and keyboard focus.
   let cursor=box.firstElementChild;
   const place=node=>{if(cursor===node)cursor=cursor.nextElementSibling;else box.insertBefore(node,cursor);};
   if(box.querySelector('.empty')){box.replaceChildren();cursor=null;}
   if(!data.history.length&&!data.preview&&!optimistic){const empty=document.createElement('div');empty.className='empty';const logo=document.createElement('img');logo.src='/assets/pendant.svg';logo.alt='Augment';logo.className='pendant large';empty.append(logo);box.append(empty);}
   const reveals=[];
   for(const [index,entry] of entries.entries()){
    let decision=null;if(entry.role==='assistant'){try{decision=JSON.parse(entry.content);}catch{}}
    if(entry.role==='tool')continue;
    if(decision?.kind==='tool'||entry.content==='[Structured tool invocation omitted for privacy.]'||entry.content==='[Tool payload omitted for privacy.]')continue;
    const key=selected+':'+index+':'+entry.role;let article=messageNodes.get(key);if(optimistic?.id===selected&&optimistic.index===index&&entry.role==='user'&&entry.content===optimistic.text){article=optimistic.article;article.dataset.revealKey=key;messageNodes.set(key,article);}const existed=!!article;
    const signature=JSON.stringify(entry);
    if(article && snapshots.get(article)===signature){place(article);continue;}
    article ??= document.createElement('article');
    snapshots.set(article,signature);
    if(!existed){article.className='message '+entry.role;article.dataset.revealKey=key;messageNodes.set(key,article);}const label=document.createElement('span');label.className='message-label';label.textContent=entry.role==='user'?(entry.pendingInput?'You · queued update':'You'):(dock?.displayName()||dock?.identity()||'Augment');if(entry.role==='assistant'&&dock){const holder=document.createElement('span');holder.dataset.agentBadge=dock.identity();holder.append(dock.badge(dock.identity()));label.prepend(holder);}
    if(typeof entry.recordedAt==='string'&&Number.isFinite(Date.parse(entry.recordedAt))){const date=new Date(entry.recordedAt),time=document.createElement('time');time.dateTime=entry.recordedAt;time.textContent=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});time.title=date.toLocaleString();time.setAttribute('aria-label',time.title);label.append(time);}
    let text=article.querySelector('.message-text');if(!text){text=document.createElement('div');text.className='message-text';}const priorRaw=text.dataset.content||'',changed=priorRaw!==entry.content;let from=0;if(changed){if(entry.role==='assistant'){if(existed)from=window.AugmentMarkdown.appendBoundary(priorRaw,entry.content);window.AugmentMarkdown.render(text,entry.content);}else text.textContent=entry.content;text.dataset.content=entry.content;}article.replaceChildren(label,text);if(entry.missingMedia){const note=document.createElement('p');note.className='media-unavailable';note.textContent='Stored attachment unavailable.';article.append(note);}for(const file of [...(entry.images||[]),...(entry.files||[])])article.append(mediaCard(file,selected));place(article);if(!existed)reveals.push({text:article,key:'history:'+key,baseline:!firstHistory&&!observedSessions.has(selected)});else if(changed&&from<text.textContent.length)reveals.push({text,key:'batch:'+key+':'+entry.content.length,from});
   }
   if(optimistic?.id===selected&&!snapshots.has(optimistic.article))place(optimistic.article);
   while(cursor){const next=cursor.nextElementSibling;cursor.remove();cursor=next;}observedSessions.add(selected);revision=stamp;positions.set(selected,{top,following:atBottom});restorePosition();for(const item of reveals)window.AugmentReveal.reveal(item.text,{key:item.key,baseline:item.baseline,from:item.from||0});firstHistory=false;for(const [key,node]of messageNodes)if(!node.isConnected&&node!==optimistic?.article)messageNodes.delete(key);
  }
  window.AugmentWidgets.activity($('activity'),data.activity||[],selected);
  window.AugmentExperience?.update(data,selected);
 }
 // A tab owns notifications only for work it submitted. Opt in locally; the
 // normal idle timer and all expensive view updates still stop when hidden.
 const cue=$('cue'), pendingCues=new Map();
 let audio,watchTimer,watching=false,muted=true;
 try{muted=localStorage.getItem('augment-chime')!=='on';}catch{}
 function armAudio(){
  if(muted||!window.AudioContext)return;
  try{audio??=new AudioContext();if(audio.state==='suspended')audio.resume().catch(()=>{});}catch{}
 }
 cue.disabled=!window.AudioContext;cue.setAttribute('aria-pressed',String(!muted));
 cue.onclick=()=>{
  muted=!muted;cue.setAttribute('aria-pressed',String(!muted));
  try{localStorage.setItem('augment-chime',muted?'off':'on');}catch{}
  if(muted){pendingCues.clear();clearTimeout(watchTimer);audio?.close().catch(()=>{});audio=null;}
  else armAudio();
 };
 function chime(){
  if(muted||audio?.state!=='running'||(!document.hidden&&document.hasFocus()))return;
  const oscillator=audio.createOscillator(),level=audio.createGain(),t=audio.currentTime;
  oscillator.frequency.setValueAtTime(659,t);oscillator.frequency.exponentialRampToValueAtTime(784,t+.085);
  level.gain.setValueAtTime(0,t);level.gain.linearRampToValueAtTime(.045,t+.012);
  level.gain.exponentialRampToValueAtTime(.0001,t+.26);
  oscillator.connect(level);level.connect(audio.destination);oscillator.start(t);oscillator.stop(t+.27);
 }
 function settleCues(list){
  let ring=false;
  for(const [id,previous] of pendingCues){
   const row=list.find(s=>s.id===id);
   if(row?.busy)continue;
   pendingCues.delete(id);
   if(row&&!row.error&&row.completed>previous)ring=true;
  }
  if(ring)chime();
 }
 function watchCues(){
  clearTimeout(watchTimer);
  if(!document.hidden||!pendingCues.size||watching)return;
  watchTimer=setTimeout(async()=>{
   watching=true;
   try{
    const response=await fetch('/api/sessions',{cache:'no-store'});
    if(response.status===401)pendingCues.clear();
    if(response.ok&&document.hidden)settleCues((await response.json()).sessions);
   }catch{/* Ignore a transient disconnect. Never replay a turn. */}
   finally{watching=false;watchCues();}
  },1800);
 }
 async function refresh(){if(refreshing)return;refreshing=true;const epoch=activityEpoch;try{
  const {sessions,work}=await api('/api/sessions');if(epoch!==activityEpoch)return;
  settleCues(sessions);
  // Busy metadata must not wait behind optional effects, filtering or history.
  document.body.classList.toggle('working',work?.working??sessions.some(session=>session.busy));
  pace(document.body.classList.contains('working'));
  window.AugmentExperience?.sessions(sessions,work,selected,switchTo);
  const current=sessions.find(session=>session.id===selected);if(current)renderTurnState(current);
  const search=$('session-search').value,archived=$('show-archived').checked;const visible=!search?sessions.filter(s=>Boolean(s.archived)===archived):(await api('/api/sessions?'+new URLSearchParams({search,archived:String(archived)}))).sessions;
  const effects=await api('/api/effects');if(typeof effects?.enabled==='boolean')window.AugmentReveal.configure(effects);
  // WebUI turns and this runtime's admitted background reviews; never infer
  // unobserved CLI/A2A work or mark a review as a foreground conversation turn.
  if(epoch!==activityEpoch)return;
  if(!selected){const retained=localStorage.getItem('augment-web-session');selected=sessions.some(s=>s.id===retained)?retained:sessions[0]?.id;if(selected)localStorage.setItem('augment-web-session',selected);}
  window.AugmentWidgets.conversations($('sessions'),visible,selected,{select:switchTo,menu:openMenu,pin:togglePin,inventory:sessions});
  if(!selected){refreshing=false;await create();return;}if(!drafts.has(selected))await restoreDraft(selected);
  const id=selected;const data=await api('/api/sessions/'+id);if(id===selected&&epoch===activityEpoch){render(data);const entry=await api('/api/sessions/'+id+'/private-entry');if(id===selected&&epoch===activityEpoch)privateEntry.show(id,entry.prompt);}dock?.refreshCommunications();
 if(!connected){connected=true;for(const [id,d]of drafts)if(d.dirty)saveDraft(id).then(()=>{submissionErrors.delete(id);if(id===selected)error('');}).catch(e=>chatError(id,e));}$('turn-status').dataset.connected='true';}catch(e){privateEntry.close();connected=false;window.AugmentExperience?.disconnected();$('turn-status').dataset.connected='false';$('turn-status').textContent='Disconnected';error('Disconnected. Unsaved edits are only in this page until a server save succeeds; closing can lose them. '+e.message);}finally{refreshing=false;if(epoch!==activityEpoch)void refresh();}}
 $('composer').onsubmit=async event=>{event.preventDefault();if(!selected||pending||uploading||(!$('message').value.trim()&&!drafts.get(selected)?.images?.length))return;armAudio();const focusOrigin=document.activeElement,restoreFocus=focusOrigin===$('message')||focusOrigin===$('send');const id=selected,text=$('message').value,key='pending:'+id+':'+performance.now();pending=true;$('message').disabled=true;submissionErrors.delete(id);$('send').disabled=true;error('');const article=document.createElement('article'),label=document.createElement('span'),body=document.createElement('div');article.className='message user';article.dataset.revealKey=key;label.className='message-label';label.textContent='You';body.className='message-text';body.textContent=text;body.dataset.content=text;article.append(label,body);window.AugmentExperience?.origin(false,true);$('messages').append(article);$('messages').scrollTop=$('messages').scrollHeight;optimistic={id,article,text,index:null};window.AugmentReveal.reveal(article,{key:'send:'+key});try{const before=await api('/api/sessions/'+id);optimistic.index=before.history.length;revision='';await saveDraft(id);const d=drafts.get(id);const admitted=await api('/api/sessions/'+id+'/turn',{message:text,draftRevision:d.revision,images:(d.images||[]).map(i=>i.id)});if(admitted.busy===true){if(!muted){pendingCues.set(id,before.completed??0);watchCues();}window.AugmentMemoryMap?.admitted();activityEpoch++;document.body.classList.add('working');pace(true);if(selected===id){window.AugmentExperience?.signal('work');renderTurnState({busy:true,runtime:{state:'ready'}});}}d.text='';d.images=[];d.dirty=false;d.revision++;if(selected===id)renderDraftImages();if(selected===id&&$('message').value===text){$('message').value='';grow();}}catch(e){article.remove();for(const [key,node]of messageNodes)if(node===article)messageNodes.delete(key);submissionErrors.set(id,e.message);if(selected===id)error(e.message);}finally{optimistic=null;pending=false;if(selected===id){$('message').disabled=false;if(restoreFocus&&document.activeElement===document.body)$('message').focus({preventScroll:true});}revision='';await refresh();}};
 $('message').onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();$('composer').requestSubmit();}};
 $('interrupt').onclick=async()=>{const id=selected;if(stopping.has(id))return;stopping.add(id);$('interrupt').disabled=true;$('turn-status').textContent='Stopping…';try{await api('/api/sessions/'+id+'/interrupt',{});}catch(e){stopping.delete(id);$('interrupt').disabled=false;error(e.message);}};
 // One adaptive view timer; a hidden page can only check outstanding opt-in cues.
 let timer, period;
 function pace(active){
  const next=active?320:1600;
  if(period===next)return;
  clearInterval(timer);period=next;
  if(!document.hidden)timer=setInterval(()=>{if(!document.hidden)void refresh();},next);
 }
 document.addEventListener('visibilitychange',()=>{
  clearInterval(timer);period=0;watchCues();
  if(!document.hidden){pace(document.body.classList.contains('working'));void refresh();}
 });
 pace(false);refresh();
}
