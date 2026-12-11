'use strict';
window.AugmentDock=(()=>{
 const ids=t=>typeof t==='string'?[t]:t?[...ids(t.first),...ids(t.second)]:[];
 const prune=(t,id)=>{if(typeof t==='string')return t===id?null:t;const first=prune(t.first,id),second=prune(t.second,id);return !first?second:!second?first:{...t,first,second};};
 const remove=(t,id)=>id==='chat'?t:prune(t,id);
 function move(tree,id,target,position){if(id===target)return tree;if(!ids(tree).includes(target)||!['top','bottom','left','right'].includes(position))throw Error('Invalid destination');const rest=prune(tree,id);const insert=t=>{if(t===target){const before=position==='top'||position==='left';return {axis:position==='top'||position==='bottom'?'y':'x',ratio:.5,first:before?id:t,second:before?t:id};}return typeof t==='string'?t:{...t,first:insert(t.first),second:insert(t.second)};};return insert(rest);}
 const defaults=()=>({revision:0,layout:{axis:'x',ratio:.17,first:'conversations',second:{axis:'x',ratio:.745,first:'chat',second:'activity'}},appearances:{}});
 const colors=['#f97316','#ef4444','#f59e0b','#eab308','#84cc16','#22c55e','#14b8a6','#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef','#ec4899','#94a3b8'];
 const names={chat:'Conversation',agents:'Agents',conversations:'Conversations',activity:'Activity',backchatter:'Backchatter','memory-map':'Memory Map'};
 async function init(api){
 const retained=new Map([...document.querySelectorAll('[id]')].map(el=>[el.id,el]));const $=id=>document.getElementById(id)||retained.get(id),host=$('dock');if(!host)return;
  let communication=true,settings=defaults(),draft=null,self='Augment',displayName='Augment',editing=false,dragged=null,saving=false,knownAgents=['Augment'];const nodes=new Map(),sides={left:innerWidth<900,right:innerWidth<900};let narrow=innerWidth<900;
  try{const value=await api('/api/mod-widgets');for(const widget of value?.widgets||[]){if(typeof widget.id!=='string'||typeof widget.title!=='string'||typeof widget.text!=='string'||names[widget.id])continue;names[widget.id]=widget.title;const panel=document.createElement('aside'),heading=document.createElement('div'),title=document.createElement('h2'),text=document.createElement('div');panel.dataset.widgetId=widget.id;panel.className='mod-widget';heading.className='panel-heading';title.textContent=widget.title;text.className='mod-widget-text';text.textContent=widget.text;heading.append(title);panel.append(heading,text);host.append(panel);}}catch{}
  for(const id of Object.keys(names)){const node=document.querySelector('[data-widget-id="'+id+'"]');if(node)nodes.set(id,node);}
  const notify=message=>{$('layout-error').textContent=message||'';};
  const current=()=>draft||settings;
  // A submitted snapshot owns the editor until its response settles. Guard the
  // handlers too: disabled buttons alone do not cover keyboard, drag or dialogs.
  const lockedControls=new Map();
  function lockControls(){
   for(const el of document.querySelectorAll('#layout-toolbar button,#layout-toolbar select,.widget-edit-bar button,.agent-edit,#appearance-form input,#appearance-form button')){
    if(saving){if(!lockedControls.has(el))lockedControls.set(el,el.disabled);el.disabled=true;}
    else if(lockedControls.has(el)){el.disabled=lockedControls.get(el);lockedControls.delete(el);}
   }
   for(const el of document.querySelectorAll('.widget-handle'))el.draggable=editing&&!saving;
   for(const el of document.querySelectorAll('.dock-divider'))el.setAttribute('aria-disabled',String(saving));
  }
  document.addEventListener('click',e=>{if(saving&&e.target.closest('a[href]')){e.preventDefault();e.stopImmediatePropagation();notify('Wait for Save to finish before leaving.');}},true);
  addEventListener('beforeunload',e=>{if(saving){e.preventDefault();e.returnValue='';}});
  function badge(id){const a=current().appearances[id]||{color:colors[0],abbreviation:id.slice(0,1)};const el=document.createElement('span');el.className='agent-badge';el.textContent=a.abbreviation;el.style.setProperty('--agent-color',a.color);el.title=id;return el;}
  function applyBadges(){for(const el of document.querySelectorAll('[data-agent-badge]')){el.replaceChildren(badge(el.dataset.agentBadge));}}
  function setSides(){
   for(const side of ['left','right']){
    const items=[...nodes].filter(([id,node])=>id!=='chat'&&node.isConnected&&node.dataset.dockSide===side);
    const handle=$('corner-'+side);
    handle.hidden=!items.length;
    handle.textContent=items.length===1?names[items[0][0]]:side==='left'?'Left widgets':'Right widgets';
    handle.title=items.map(([id])=>names[id]).join(' · ');
   }
   const sessionSide=nodes.get('conversations').dataset.dockSide;
   $('toggle-sessions').setAttribute('aria-expanded',String(nodes.get('conversations').isConnected&&!sides[sessionSide]));
   for(const [id,node]of nodes){if(id==='chat')continue;const side=node.dataset.dockSide;if(!editing)node.inert=sides[side];else node.inert=false;}document.body.classList.toggle('left-collapsed',sides.left);document.body.classList.toggle('right-collapsed',sides.right);$('corner-left').setAttribute('aria-expanded',String(!sides.left));$('corner-right').setAttribute('aria-expanded',String(!sides.right));}
  function render(){document.dispatchEvent(new Event('augment-dock-before-layout'));const active=document.activeElement;for(const node of nodes.values())node.remove();host.replaceChildren();
   const tree=current().layout;
   const minimum=t=>typeof t==='string'?(t==='chat'?360:160):t.axis==='x'?minimum(t.first)+minimum(t.second)+7:Math.max(minimum(t.first),minimum(t.second));
   function build(t,path='',side='',availableWidth=host.clientWidth||innerWidth,preferredWidth=availableWidth){
    if(typeof t==='string'){const node=nodes.get(t);if(!node)return document.createElement('div');node.dataset.dockSide=side;node.hidden=false;return node;}
    const split=document.createElement('div');const axis=!editing&&innerWidth<700&&t.axis==='x'?'y':t.axis;split.className='dock-split axis-'+axis;split.dataset.path=path;let effective=t.ratio;const usable=Math.max(1,availableWidth-7);if(axis==='x'&&ids(t).includes('chat')){const firstMin=minimum(t.first),secondMin=minimum(t.second);if(usable>=firstMin+secondMin)effective=Math.max(firstMin/usable,Math.min(1-secondMin/usable,effective));}
    const preferredUsable=Math.max(1,preferredWidth-7),preferredFirst=t.ratio*preferredUsable,preferredSecond=(1-t.ratio)*preferredUsable;
    if(axis==='x'&&!editing&&ids(t).includes('chat')){if(!ids(t.first).includes('chat'))effective=Math.min(.9,preferredFirst/usable);if(!ids(t.second).includes('chat'))effective=Math.max(.1,1-preferredSecond/usable);}
    split.style.setProperty('--ratio',axis==='x'?(effective*usable)+'px':(axis!==t.axis?(ids(t.first).includes('chat')?65:35):t.ratio*100)+'%');
    const divider=document.createElement('div');divider.className='dock-divider';divider.role='separator';divider.tabIndex=0;divider.setAttribute('aria-label','Resize adjacent widgets');divider.setAttribute('aria-orientation',t.axis==='x'?'vertical':'horizontal');divider.setAttribute('aria-valuemin','10');divider.setAttribute('aria-valuemax','90');divider.setAttribute('aria-valuenow',Math.round(t.ratio*100));
    const commitResize=async()=>{if(editing||saving)return;saving=true;lockControls();try{settings=await api('/api/widgets',structuredClone(settings));notify('');}catch(e){notify(e.message);}finally{saving=false;lockControls();render();}};
    const change=ratio=>{if(saving)return;const r=split.getBoundingClientRect();let low=.1,high=.9;if(t.axis==='x'){const usable=Math.max(1,r.width-7),firstMin=minimum(t.first),secondMin=minimum(t.second);if(usable>=firstMin+secondMin){low=Math.max(low,firstMin/usable);high=Math.min(high,1-secondMin/usable);}}t.ratio=Math.max(low,Math.min(high,ratio));split.style.setProperty('--ratio',t.axis==='x'?(t.ratio*Math.max(1,r.width-7))+'px':t.ratio*100+'%');divider.setAttribute('aria-valuenow',Math.round(t.ratio*100));};
    let dragging=false;divider.onpointerdown=e=>{if(saving)return;dragging=true;divider.setPointerCapture(e.pointerId);e.preventDefault();};divider.onpointermove=e=>{if(!dragging)return;const r=split.getBoundingClientRect();change(t.axis==='x'?(e.clientX-r.left)/r.width:(e.clientY-r.top)/r.height);};divider.onpointerup=divider.onpointercancel=()=>{if(!dragging)return;dragging=false;void commitResize();};divider.onkeydown=e=>{if(saving||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();change(e.key==='Home'?.1:e.key==='End'?.9:t.ratio+(['ArrowLeft','ArrowUp'].includes(e.key)?-.05:.05));void commitResize();};
    let firstSide=side,secondSide=side;if(t.axis==='x'&&ids(t).includes('chat')){if(!ids(t.first).includes('chat'))firstSide='left';if(!ids(t.second).includes('chat'))secondSide='right';}
    const firstOff=!editing&&!ids(t.first).includes('chat')&&sides[firstSide],secondOff=!editing&&!ids(t.second).includes('chat')&&sides[secondSide];
    split.append(build(t.first,path+'0',firstSide,axis==='x'?(secondOff?availableWidth:effective*usable):availableWidth,axis==='x'?preferredFirst:preferredWidth),divider,build(t.second,path+'1',secondSide,axis==='x'?(firstOff?availableWidth:(1-effective)*usable):availableWidth,axis==='x'?preferredSecond:preferredWidth));
    const firstIDs=ids(t.first),secondIDs=ids(t.second);if(!editing){const hidden=xs=>!xs.includes('chat')&&xs.every(id=>sides[nodes.get(id)?.dataset.dockSide]);if(hidden(firstIDs)){split.children[0].hidden=true;divider.hidden=true;split.classList.add('first-hidden');}if(hidden(secondIDs)){split.children[2].hidden=true;divider.hidden=true;split.classList.add('second-hidden');}}
    return split;
   }host.append(build(tree));document.body.classList.toggle('layout-editing',editing);$('layout-toolbar').hidden=!editing;
   for(const [id,node]of nodes){const h=node.querySelector('.widget-handle');h.hidden=!editing;h.draggable=editing;node.querySelector('.widget-remove').hidden=!editing||id==='chat';}
   const absent=Object.keys(names).filter(id=>!ids(tree).includes(id));$('widget-add').replaceChildren(...absent.map(id=>new Option(names[id],id)));$('widget-add-button').disabled=!absent.length;
   $('widget-source').replaceChildren(...ids(tree).map(id=>new Option(names[id],id)));$('widget-target').replaceChildren(...ids(tree).map(id=>new Option(names[id],id)));applyBadges();setSides();lockControls();if(active?.isConnected)active.focus({preventScroll:true});document.dispatchEvent(new Event('augment-dock-layout'));
  }
  function edit(){if(saving)return;draft=structuredClone(settings);editing=true;notify('');render();}
  for(const [id,node]of nodes){const bar=document.createElement('div');bar.className='widget-edit-bar';const h=document.createElement('button');h.className='widget-handle';h.textContent='⠿ '+names[id];h.setAttribute('aria-label','Move '+names[id]);h.hidden=true;h.ondragstart=e=>{if(saving||!editing){e.preventDefault();return;}dragged=id;e.dataTransfer.setData('text/plain',id);};h.ondragend=()=>{dragged=null;document.querySelectorAll('[data-drop]').forEach(n=>delete n.dataset.drop);};const removeButton=document.createElement('button');removeButton.textContent='×';removeButton.className='widget-remove';removeButton.hidden=true;removeButton.setAttribute('aria-label','Remove '+names[id]);removeButton.onclick=()=>{if(saving||!editing)return;draft.layout=remove(draft.layout,id);render();};bar.append(h,removeButton);node.prepend(bar);
   node.ondragover=e=>{if(saving||!editing||!dragged||dragged===id)return;e.preventDefault();const r=node.getBoundingClientRect();node.dataset.drop=e.clientY<r.y+r.height/2?'top':'bottom';};node.ondragleave=()=>delete node.dataset.drop;node.ondrop=e=>{e.preventDefault();if(!saving&&editing&&dragged&&dragged!==id){draft.layout=move(draft.layout,dragged,id,node.dataset.drop||'top');delete node.dataset.drop;render();}};
  }
  $('layout-save').onclick=async()=>{if(saving||!editing)return;saving=true;dragged=null;lockControls();try{settings=await api('/api/widgets',structuredClone(draft));draft=null;editing=false;notify('');history.replaceState(null,'','/');}catch(e){notify(e.message);}finally{saving=false;lockControls();render();}};
  $('layout-cancel').onclick=()=>{if(saving)return;draft=null;editing=false;notify('');render();history.replaceState(null,'','/');};$('layout-reset').onclick=()=>{if(saving||!editing)return;draft.layout=defaults().layout;render();};$('widget-add-button').onclick=()=>{if(saving||!editing)return;const id=$('widget-add').value;if(!id)return;draft.layout={axis:'x',ratio:.22,first:id,second:draft.layout};render();};$('widget-move').onclick=()=>{if(saving||!editing)return;try{draft.layout=move(draft.layout,$('widget-source').value,$('widget-target').value,$('widget-position').value);render();}catch(e){notify(e.message);}};
  const toggle=async side=>{
   if(editing)return;
   if(narrow){sides[side]=!sides[side];sides[side==='left'?'right':'left']=true;render();return;}
   if(saving)return;
   const next=structuredClone(settings);next.panels={left:false,right:false,...settings.panels,[side]:!sides[side]};
   sides[side]=next.panels[side];saving=true;render();
   try{settings=await api('/api/widgets',next);notify('');}
   catch(e){sides[side]=!sides[side];notify(e.message);render();}
   finally{saving=false;lockControls();}
  };$('corner-left').onclick=()=>toggle('left');$('corner-right').onclick=()=>toggle('right');$('toggle-sessions').onclick=()=>{
   const node=nodes.get('conversations');
   if(!node.isConnected){$('navigate')?.click();return;}
   if(!node.dataset.dockSide){$('session-search').focus();return;}
   toggle(node.dataset.dockSide);
  };
  if($('edit-dock'))$('edit-dock').onclick=()=>{if(editing)$('layout-cancel').click();else edit();};
  document.addEventListener('keydown',e=>{if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!['ArrowLeft','ArrowRight'].includes(e.key)||editing||document.querySelector('dialog[open]')||String(getSelection())||e.target.closest('input,textarea,select,button,a,summary,[contenteditable]:not([contenteditable=false]),[role]'))return;e.preventDefault();toggle(e.key==='ArrowLeft'?'left':'right');});addEventListener('resize',()=>{const next=innerWidth<900;if(next!==narrow){Object.assign(sides,next?{left:true,right:true}:{left:false,right:false,...settings.panels});narrow=next;}render();});
  const appearance=$('appearance-dialog');let editingAgent=self;
  function openAppearance(id){if(saving)return;editingAgent=id;const a=settings.appearances[id]||{abbreviation:id.slice(0,1),color:colors[0]};$('appearance-name').textContent=id;$('agent-abbreviation').value=a.abbreviation;$('appearance-error').textContent='';$('agent-colors').replaceChildren(...colors.map((color,i)=>{const label=document.createElement('label'),input=document.createElement('input');input.type='radio';input.name='agent-color';input.value=color;input.checked=color===a.color;input.setAttribute('aria-label','Color '+(i+1));label.style.setProperty('--swatch',color);label.append(input);return label;}));appearance.showModal();$('agent-abbreviation').focus();}
  appearance.addEventListener('cancel',e=>{if(saving)e.preventDefault();});$('appearance-cancel').onclick=()=>{if(!saving)appearance.close();};$('appearance-form').onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;lockControls();try{const next=structuredClone(settings);next.appearances[editingAgent]={abbreviation:$('agent-abbreviation').value,color:document.querySelector('[name=agent-color]:checked').value};settings=await api('/api/widgets',next);if(draft){draft.revision=settings.revision;draft.appearances=structuredClone(settings.appearances);}applyBadges();appearance.close();}catch(e){$('appearance-error').textContent=e.message;}finally{saving=false;lockControls();}};
  function agents(list){const stamp=JSON.stringify(list);if($('agent-list').dataset.agents===stamp)return;$('agent-list').dataset.agents=stamp;$('agent-list').replaceChildren();for(const id of list){const row=document.createElement('div');row.className='agent-row';const holder=document.createElement('span');holder.dataset.agentBadge=id;holder.append(badge(id));const name=document.createElement('span');name.textContent=id===self?displayName:id;const editButton=document.createElement('button');editButton.className='agent-edit';editButton.textContent='⋯';editButton.setAttribute('aria-label','Edit '+id+' appearance');editButton.onclick=()=>openAppearance(id);row.oncontextmenu=e=>{e.preventDefault();openAppearance(id);};row.append(holder,name,editButton);$('agent-list').append(row);}lockControls();}
  try{const loaded=await api('/api/widgets');if(loaded?.layout&&loaded?.appearances)settings=loaded;if(!narrow)Object.assign(sides,settings.panels);const identity=await api('/api/self');communication=identity?.communication!==false;self=identity?.id||self;displayName=identity?.name||self;$('agent-menu-toggle').textContent=displayName;knownAgents=identity?.agents?.map(a=>a.id)||[self];agents(knownAgents);}catch(e){notify('Settings unavailable: '+e.message);}render();if(new URLSearchParams(location.search).has('edit-layout'))edit();
  let communicationRecords=new Map(),nextPage=null,taskFilter='',loading=false;
  const allButton=document.createElement('button');allButton.textContent='All exchanges';allButton.hidden=true;nodes.get('backchatter').querySelector('.panel-heading').append(allButton);
  let exchangeStamp='';
  function renderCommunications(notice){
   const stamp=JSON.stringify([notice,nextPage,taskFilter,[...communicationRecords.keys()]]);
   if(exchangeStamp===stamp)return;exchangeStamp=stamp;const box=$('backchatter-log'),scroll=box.scrollTop;box.replaceChildren();const note=document.createElement('details'),caption=document.createElement('summary');caption.textContent='About these exchanges';note.append(caption,document.createTextNode(notice));box.append(note);for(const record of [...communicationRecords.values()].sort((a,b)=>(Number.isFinite(Date.parse(b.at))?Date.parse(b.at):-Infinity)-(Number.isFinite(Date.parse(a.at))?Date.parse(a.at):-Infinity)||b.sequence-a.sequence)){const article=document.createElement('article');article.dataset.communicationId=record.id;const heading=document.createElement('div');heading.append(badge(record.sender),document.createTextNode(record.sender+' → '),badge(record.recipient),document.createTextNode(record.recipient+' · '+record.kind));if(record.at){const time=document.createElement('time');time.dateTime=record.at;time.textContent=' · '+new Date(record.at).toLocaleString();heading.append(time);}const text=document.createElement('pre');text.textContent=record.text;article.append(heading,text);
    if(record.taskId){
     const open=document.createElement('button');open.className='exchange';open.textContent='View exchange';
     open.onclick=()=>{taskFilter=record.taskId;communicationRecords.clear();nextPage=null;allButton.hidden=false;allButton.focus();communications();};
     article.append(open);
    }
    box.append(article);}box.scrollTop=scroll;$('backchatter-more').hidden=!nextPage;if(taskFilter)box.dataset.taskId=taskFilter;else delete box.dataset.taskId;}
  async function communications(older=false){
   if(!communication){$('backchatter-log').textContent='A2A is off. Enable and configure it in Admin to view exchanges.';return;}
   if(loading)return;loading=true;const filter=taskFilter;try{
   // Refresh the loaded time range, not just the first arrival page. A delayed
   // origin can insert between pages; dedupe stable IDs and advance a time cursor.
   const wanted=older?25:Math.max(25,communicationRecords.size);let count=0,cursor=older?nextPage:null,notice='';
   do{const params=new URLSearchParams({limit:'25'});if(filter)params.set('taskId',filter);if(cursor)params.set('before',String(cursor));const page=await api('/api/backchatter?'+params);if(taskFilter!==filter||!page||!Array.isArray(page.records))return;for(const record of page.records)communicationRecords.set(record.id,record);count+=page.records.length;cursor=page.next;notice=page.notice;if(!page.records.length)break;}while(!older&&cursor&&count<wanted);
   nextPage=cursor;renderCommunications(notice);const participants=[...new Set([...knownAgents,...communicationRecords.values()].flatMap(v=>typeof v==='string'?[v]:[v.sender,v.recipient]))];if(participants.length>1)agents(participants);
  }catch(e){exchangeStamp='';$('backchatter-log').textContent='Communication unavailable: '+e.message;}finally{loading=false;}}
  $('backchatter-more').onclick=()=>communications(true);allButton.onclick=()=>{taskFilter='';communicationRecords.clear();nextPage=null;allButton.hidden=true;communications();};communications();
  return {badge,fold(){if(narrow&&!editing){sides.left=sides.right=true;render();}},identity:()=>self,displayName:()=>displayName,agents,refreshCommunications:()=>communications(),openExchange:async id=>{if(!ids(current().layout).includes('backchatter'))settings={...settings,layout:move(settings.layout,'backchatter','chat','left')};taskFilter=id;communicationRecords.clear();nextPage=null;allButton.hidden=false;sides.left=sides.right=false;render();await communications();nodes.get('backchatter').querySelector('h2').tabIndex=-1;nodes.get('backchatter').querySelector('h2').focus();}};
 }
 return Object.freeze({ids,remove,move,defaults,init});
})();
