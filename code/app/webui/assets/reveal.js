'use strict';
// Cosmetic, viewport-only canvases. No text node, layout, selection or accessible
// name is ever replaced. Call reveal(root,{key}) from widgets; force is reserved
// for a deliberate reopen, not render/resize/scroll.
window.AugmentReveal=(()=>{
 const seen=new Set(),active=new Map(),slots=new Set();
 const excluded='script,style,canvas,textarea,input,select,option,[contenteditable]:not([contenteditable=false]),#composer,[data-text-effects=off],.sr-only';
 let settings={enabled:true,preset:'mixed',duration:800},frame=0,observer=null,scheduled=false;
 const reduced=()=>window.matchMedia?.('(prefers-reduced-motion:reduce)').matches;
 const alphabets={clean:'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',mixed:'01<>[]{}#%&*+=/\\░▒▓',orange:'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',binary:'01'};
 function stop(key){const a=active.get(key);if(a){a.canvas.remove();a.node.classList.remove('decode-reveal');active.delete(key);}}
 function clear(){for(const key of active.keys())stop(key);}
 function configure(value){settings={...settings,...value};if(!settings.preset)settings.preset='mixed';if(settings.preset==='orange')settings.preset='clean';if(!settings.enabled||reduced())clear();}
 function visible(element){if(!element?.isConnected||element.closest('[hidden],[inert],dialog:not([open]),details:not([open]) > :not(summary)'))return false;const style=getComputedStyle(element);return style.display!=='none'&&style.visibility!=='hidden'&&style.opacity!=='0';}
 function bounds(element){let clip={left:0,top:0,right:innerWidth,bottom:innerHeight};for(let p=element;p;p=p.parentElement){const s=getComputedStyle(p);if(/hidden|auto|scroll|clip/.test(s.overflow+s.overflowX+s.overflowY)){const r=p.getBoundingClientRect();clip={left:Math.max(clip.left,r.left),top:Math.max(clip.top,r.top),right:Math.min(clip.right,r.right),bottom:Math.min(clip.bottom,r.bottom)};}}return clip;}
 function background(element){for(let p=element;p;p=p.parentElement){const c=getComputedStyle(p).backgroundColor;if(c&&c!=='transparent'&&c!=='rgba(0, 0, 0, 0)')return c;}return '#151719';}
 function cells(node,from=0,targets=null){
  const result=[],walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);let text,offset=0,work=0;
  const intersects=(r,clip)=>r.width>0&&r.height>0&&r.right>clip.left&&r.left<clip.right&&r.bottom>clip.top&&r.top<clip.bottom;
  while(work<12000&&(text=walk.nextNode())){work++;const start=offset;offset+=text.length;const el=text.parentElement;if(targets&&!targets.has(text)||offset<=from||!text.textContent.trim()||el.closest(excluded)||!visible(el))continue;
   const clip=bounds(el),style=getComputedStyle(el),range=document.createRange();if(clip.right<=clip.left||clip.bottom<=clip.top)continue;
   // Prune whole offscreen ranges before inspecting glyphs. Bisect large text
   // nodes so a visible suffix never requires measuring its offscreen prefix.
   // Bound all enrollment work, not just accepted visible glyphs.
   const content=text.textContent,bg=background(el);
   function visit(begin,end){if(begin>=end||work>=12000||result.length>=4000)return;range.setStart(text,begin);range.setEnd(text,end);work++;const box=range.getBoundingClientRect?.();if(box&&!intersects(box,clip))return;
    if(end-begin>64){let middle=begin+Math.floor((end-begin)/2);if(middle>begin&&/[\uDC00-\uDFFF]/.test(content[middle]))middle--;visit(begin,middle);visit(middle,end);return;}
    for(let i=begin;i<end&&work<12000&&result.length<4000;){const char=String.fromCodePoint(content.codePointAt(i)),next=i+char.length;range.setStart(text,i);range.setEnd(text,next);const begin=i;i=next;if(!char.trim())continue;work++;
     for(const r of range.getClientRects?.()||[])if(intersects(r,clip)){result.push({text,begin,end:next,clip,bg,font:style.font,color:style.color,r});if(result.length>=4000)break;}
    }
   }
   let begin=Math.max(0,from-start);if(begin>0&&/[\uDC00-\uDFFF]/.test(content[begin]))begin++;visit(begin,text.length);if(result.length>=4000)break;
  }return result;
 }
 function paint(now){frame=0;const effectColor=getComputedStyle(document.documentElement).getPropertyValue('--orange').trim();for(const [key,a]of active){if(now>=a.end||!visible(a.node)||!settings.enabled||reduced()){stop(key);continue;}const context=a.canvas.getContext('2d');if(!context){stop(key);continue;}
   const ratio=devicePixelRatio||1;if(a.canvas.width!==Math.round(innerWidth*ratio)||a.canvas.height!==Math.round(innerHeight*ratio)){a.canvas.width=Math.round(innerWidth*ratio);a.canvas.height=Math.round(innerHeight*ratio);}context.setTransform(ratio,0,0,ratio,0,0);context.clearRect(0,0,innerWidth,innerHeight);
   const progress=Math.max(0,(now-a.start)/(a.end-a.start)),alphabet=alphabets[a.preset];let index=0;
   // Freeze membership at appearance. Remeasure those exact glyphs so slides and
   // resize track real layout, but scrolling cannot enroll previously hidden text.
   for(const c of a.cells){if(index++/a.cells.length<progress||!c.text.isConnected||c.end>c.text.length||!visible(c.text.parentElement))continue;const range=document.createRange();range.setStart(c.text,c.begin);range.setEnd(c.text,c.end);const r=range.getClientRects?.()[0];if(!r)continue;const clip=bounds(c.text.parentElement);if(r.right<=clip.left||r.left>=clip.right||r.bottom<=clip.top||r.top>=clip.bottom)continue;context.save();context.beginPath();context.rect(Math.max(r.left,clip.left),Math.max(r.top,clip.top),Math.max(0,Math.min(r.right,clip.right)-Math.max(r.left,clip.left)),Math.max(0,Math.min(r.bottom,clip.bottom)-Math.max(r.top,clip.top)));context.clip();context.fillStyle=c.bg;context.fillRect(r.left,r.top,r.width,r.height);context.fillStyle=effectColor||c.color;context.font=c.font;context.textBaseline='middle';context.fillText(alphabet[Math.floor(Math.random()*alphabet.length)],r.left,r.top+r.height/2,r.width);context.restore();}
  }if(active.size)frame=requestAnimationFrame(paint);
 }
 function reveal(node,{key,force=false,from=0,baseline=false,targets=null}={}){if(!node||!key||node.closest(excluded))return;if(seen.has(key)&&!force)return;seen.add(key);if(baseline||!settings.enabled||reduced()||!visible(node))return;const list=cells(node,from,targets);if(!list.length)return;stop(key);const canvas=document.createElement('canvas');canvas.className='text-reveal-overlay';canvas.dataset.textReveal=key;canvas.dataset.duration=String(settings.duration);canvas.setAttribute('aria-hidden','true');(node.closest('dialog[open]')||document.body).append(canvas);const start=performance.now();active.set(key,{node,canvas,start,end:start+settings.duration,cells:list,preset:settings.preset});if(!frame)frame=requestAnimationFrame(paint);}
 function keyFor(text){const el=text.parentElement,anchor=el.closest('[data-reveal-key],[data-key],[data-communication-id],[data-session-id],[id],[data-widget-id]')||document.body;let path='',n=text;while(n&&n!==anchor){path=':'+Array.prototype.indexOf.call(n.parentNode.childNodes,n)+path;n=n.parentNode;}const identity=anchor.dataset.revealKey||anchor.dataset.key||anchor.dataset.communicationId||anchor.dataset.sessionId||anchor.id||anchor.dataset.widgetId||'body';return identity+path;}
 function scan(root){if(!root?.isConnected||!visible(root))return;const enrolled=new Set([...active.values()].flatMap(a=>a.cells.map(c=>c.text))),walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let text;const fresh=[];while((text=walker.nextNode())){const el=text.parentElement;if(!text.textContent.trim()||el.closest(excluded+',#messages')||!visible(el))continue;const key=keyFor(text);if(slots.has(key))continue;slots.add(key);if(!enrolled.has(text))fresh.push({text,key});}if(fresh.length){const key='appearance:'+fresh.map(x=>x.key).join('|');reveal(root,{key,targets:new Set(fresh.map(x=>x.text))});}}
 function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;scan(document.body);});}
 function panel(node){if(!node)return;reveal(node,{key:'panel:'+(node.id||node.dataset.widgetId||'popup'),force:true});}
 function tooltips(){let owner=null,tooltip=null,title='',description=null;function close(){if(owner){owner.title=title;if(description===null)owner.removeAttribute('aria-describedby');else owner.setAttribute('aria-describedby',description);}tooltip?.remove();owner=tooltip=null;}
  function open(event){const target=event.target.closest?.('[title]');if(!target||target.closest(excluded)||!target.title.trim())return;if(owner===target)return;close();owner=target;title=target.title;description=target.getAttribute('aria-describedby');target.removeAttribute('title');tooltip=document.createElement('div');tooltip.id='augment-text-tooltip';tooltip.role='tooltip';tooltip.className='text-tooltip';tooltip.textContent=title;target.setAttribute('aria-describedby',[description,tooltip.id].filter(Boolean).join(' '));(target.closest('dialog[open]')||document.body).append(tooltip);const r=target.getBoundingClientRect(),t=tooltip.getBoundingClientRect();tooltip.style.left=Math.max(8,Math.min(r.left,innerWidth-t.width-8))+'px';tooltip.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-t.height-8))+'px';panel(tooltip);}
  document.addEventListener('pointerover',open);document.addEventListener('focusin',open);for(const name of ['pointerout','focusout'])document.addEventListener(name,e=>{if(owner&&!owner.contains(e.relatedTarget))close();});document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});document.addEventListener('scroll',close,true);window.addEventListener('resize',close);
 }
 function start(root=document.body){if(observer)return;scan(root);observer=new MutationObserver(records=>{for(const r of records){if(r.type==='attributes'&&r.oldValue!==r.target.getAttribute(r.attributeName)&&r.target.matches('[role=menu],dialog,details,[data-widget-id],[data-reveal-panel]')&&visible(r.target))panel(r.target);}schedule();});observer.observe(root,{childList:true,subtree:true,characterData:true,attributes:true,attributeOldValue:true,attributeFilter:['hidden','open','inert']});tooltips();
  matchMedia?.('(prefers-reduced-motion:reduce)').addEventListener?.('change',()=>{if(reduced())clear();});
 }
 // Kept for existing plugin callers; new callers use the richer reveal API.
 function show(node,key,isReduced,baseline=false){if(seen.has(key))return;if(baseline||isReduced){seen.add(key);return;}node.classList.add('decode-reveal');setTimeout(()=>node.classList.remove('decode-reveal'),settings.duration);reveal(node,{key});}
 return Object.freeze({configure,reveal,panel,start,show,clear});
})();
const effectBody=document.body;
if(effectBody?.dataset.effectsEnabled){window.AugmentReveal.configure({enabled:effectBody.dataset.effectsEnabled==='true',preset:effectBody.dataset.effectsPreset,duration:Number(effectBody.dataset.effectsDuration)});window.AugmentReveal.start();}
