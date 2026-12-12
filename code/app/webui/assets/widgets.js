'use strict';
// Small reusable widgets, not an editor. Layout identity and preferences are
// independent of conversation content and server metadata.
window.AugmentWidgets=(()=>{
 const registry=Object.freeze([{id:'conversations',element:'sessions-panel',title:'Conversations'},{id:'activity',element:'activity-panel',title:'Activity'}].map(Object.freeze));
 for(const item of registry){const el=document.getElementById(item.element);if(el)el.dataset.widgetId=item.id;}
 const load=key=>{try{const v=JSON.parse(localStorage.getItem(key)||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch{return {};}};
 const save=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
 const acknowledgements=load('augment-web-completions'),expansions=load('augment-widget-activity-expansion');
 // Filtering may hide a conversation, but must never acknowledge or forget it.
 function conversations(box,sessions,selected,{select,menu,pin,inventory=sessions}){
  const liveIDs=new Set(inventory.map(s=>s.id));for(const id of Object.keys(acknowledgements))if(!liveIDs.has(id))delete acknowledgements[id];
  for(const session of inventory){const completed=session.completed||0;if(!Number.isSafeInteger(acknowledgements[session.id])||session.id===selected)acknowledgements[session.id]=completed;}
  save('augment-web-completions',acknowledgements);
  const stamp=JSON.stringify([selected,sessions.map(s=>[s.id,s.title,s.busy,s.completed,s.pinned,s.archived,s.revision,acknowledgements[s.id]])]);if(box.dataset.revision===stamp)return;
  const focused=document.activeElement?.dataset.sessionId;box.replaceChildren();
  const pinned=sessions.filter(s=>s.pinned&&!s.archived);
  const other=sessions.filter(s=>!s.pinned||s.archived);
  function heading(label,count){
   const title=document.createElement('h3');title.className='session-group';
   title.textContent=label+'  /  '+count;box.append(title);
  }
  if(pinned.length)heading('Pinned',pinned.length);
  for(const session of [...pinned,...other]){
   if(pinned.length&&session===other[0])heading('Recent',other.length);
   const button=document.createElement('button');button.dataset.sessionId=session.id;button.className=session.id===selected?'selected':!session.busy&&(session.completed||0)>acknowledgements[session.id]?'unseen':'';button.classList.toggle('busy',Boolean(session.busy));button.setAttribute('aria-current',String(session.id===selected));button.textContent=session.title;
   if(session.pinned)button.dataset.pinned='true';
   if(!session.archived)button.setAttribute('aria-keyshortcuts','Shift+Enter');
   if(button.classList.contains('unseen')){const flag=document.createElement('span');flag.className='unread-flag';flag.textContent='New';button.append(flag);}button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-label',session.title+(session.pinned?' — pinned':'')+(session.busy?' — working':button.classList.contains('unseen')?' — completed, unread':''));button.onclick=event=>event.shiftKey&&pin&&!session.archived?pin(session):select(session.id);button.oncontextmenu=event=>{event.preventDefault();menu(session,button,event.clientX,event.clientY);};button.onkeydown=event=>{if(event.shiftKey&&event.key==='Enter'&&pin&&!session.archived){event.preventDefault();pin(session);return;}if(event.key==='F2'||event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();menu(session,button);}};box.append(button);if(focused===session.id)button.focus();}
  box.dataset.revision=stamp;
 }
 function activity(box,events,sessionID){
  const stamp=JSON.stringify([sessionID,events]);if(box.dataset.revision===stamp)return;
  // Save before replacing nodes too: native toggle events can be queued.
  for(const detail of box.querySelectorAll('details[data-key]'))expansions[detail.dataset.key]=detail.open;
  const scroll=box.scrollTop;box.replaceChildren();
  for(const [index,event] of [...events].reverse().entries()){
   const key=sessionID+':'+(event.id||event.name+':'+(events.length-1-index)),detail=document.createElement('details');detail.dataset.key=key;detail.className='tool-record '+event.status;detail.open=expansions[key]??(event.status==='requested');
   detail.ontoggle=()=>{if(!detail.isConnected)return;expansions[key]=detail.open;const keys=Object.keys(expansions);for(const old of keys.slice(0,Math.max(0,keys.length-2000)))delete expansions[old];save('augment-widget-activity-expansion',expansions);};
   const summary=document.createElement('summary');summary.textContent=event.name+' · '+event.status;detail.append(summary);
   for(const [label,value] of [['Input',event.input],['Output',event.output]]){if(!value)continue;const h=document.createElement('h3'),pre=document.createElement('pre');h.textContent=label;pre.textContent=value;detail.append(h,pre);}box.append(detail);
  }
  if(!box.children.length){const p=document.createElement('p');p.textContent='Tool activity will appear here.';box.append(p);}box.dataset.revision=stamp;box.scrollTop=scroll;save('augment-widget-activity-expansion',expansions);
 }
 return Object.freeze({registry,conversations,activity});
})();
