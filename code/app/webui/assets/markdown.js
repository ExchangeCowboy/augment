'use strict';
// Deliberately bounded Markdown subset. All content enters text nodes, never HTML.
// Unsupported syntax stays literal. No images, HTML, styles or executable URLs.
window.AugmentMarkdown=(()=>{
 const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 function safeURL(value){
  if(/[\u0000-\u0020\u007f\\]/.test(value))return null;
  if(!/^(https?:\/\/|mailto:)/i.test(value))return null;
  try{const url=new URL(value);if(!['http:','https:','mailto:'].includes(url.protocol)||url.username||url.password)return null;return url.href;}catch{return null;}
 }
 function anchor(href,label){const el=node('a',label);el.href=href;el.target='_blank';el.rel='noopener noreferrer';return el;}
 function inline(parent,text,depth=0,links=true){
  if(depth>12){parent.append(document.createTextNode(text));return;}
  // Consume unsupported images/HTML and denied Markdown links as whole tokens.
  // Scan destinations rather than matching to the first ')' (URLs may nest them).
  const tokens=/(`+)([^`\n]+?)\1|(!?)\[([^\]\n]*)\]\(|<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\5\s*>|<[^>\n]*>|https?:\/\/[^ \n<>"']+|(\*\*|__)(.+?)\6|(\*|_)([^\n]+?)\8/gi;let start=0,match;
  while((match=tokens.exec(text))){parent.append(document.createTextNode(text.slice(start,match.index)));let el;
   if(match[1])el=node('code',match[2]);
   else if(match[3]!==undefined){
    const begin=tokens.lastIndex;let end=begin,balance=1;
    while(end<text.length&&text[end]!=='\n'&&balance){if(text[end]==='(')balance++;else if(text[end]===')')balance--;end++;}
    tokens.lastIndex=end;const literal=text.slice(match.index,end),href=balance?null:safeURL(text.slice(begin,end-1));
    if(!match[3]&&links&&href){el=anchor(href);inline(el,match[4],depth+1,false);}else el=document.createTextNode(literal);
   }else if(match[0][0]==='<')el=document.createTextNode(match[0]);
   else if(/^https?:\/\//i.test(match[0])){
    let value=match[0];
    // Sentence punctuation and unmatched wrapping ')' are not URL bytes.
    while(value){const last=value.at(-1),open={')':'(',']':'[','}':'{'}[last];if(/[.,!?;:]$/.test(value)||(open&&value.split(last).length>value.split(open).length)){value=value.slice(0,-1);continue;}break;}
    const boundary=match.index===0||/[\s([{"']/.test(text[match.index-1]);const href=links&&boundary?safeURL(value):null;
    if(href){el=anchor(href,value);tokens.lastIndex=match.index+value.length;}else el=document.createTextNode(match[0]);
   }else{el=node(match[6]?'strong':'em');inline(el,match[7]||match[9],depth+1,links);}parent.append(el);start=tokens.lastIndex;
  }parent.append(document.createTextNode(text.slice(start)));
 }
 const listItem=line=>/^(\s*)([-+*]|\d+\.)\s+(.+)$/.exec(line);
 const tableRow=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
 function blocks(parent,lines,depth=0){
  if(depth>12){parent.append(node('pre',lines.join('\n')));return;}
  for(let i=0;i<lines.length;){const line=lines[i];if(!line.trim()){i++;continue;}let match;
   if((match=/^\s*(```+|~~~+)([^\s]*)\s*$/.exec(line))){const fence=match[1],body=[];i++;while(i<lines.length&&!new RegExp('^\\s*'+fence[0]+'{'+fence.length+',}\\s*$').test(lines[i]))body.push(lines[i++]);if(i<lines.length)i++;const pre=node('pre'),code=node('code',body.join('\n'));if(/^[\w-]{1,30}$/.test(match[2]))code.dataset.language=match[2];pre.append(code);parent.append(pre);continue;}
   if((match=/^(#{1,6})\s+(.+)$/.exec(line))){const h=node('h'+match[1].length);inline(h,match[2]);parent.append(h);i++;continue;}
   if(/^\s*>/.test(line)){const body=[];while(i<lines.length&&/^\s*>/.test(lines[i]))body.push(lines[i++].replace(/^\s*> ?/,''));const quote=node('blockquote');blocks(quote,body,depth+1);parent.append(quote);continue;}
   if((match=listItem(line))){const indent=match[1].length,ordered=/\d/.test(match[2]),list=node(ordered?'ol':'ul');while(i<lines.length){const item=listItem(lines[i]);if(!item||item[1].length!==indent||/\d/.test(item[2])!==ordered)break;const li=node('li');inline(li,item[3]);i++;const nested=[];while(i<lines.length&&lines[i].trim()&&/^\s+/.test(lines[i])&&(listItem(lines[i])?.[1].length??Infinity)>indent)nested.push(lines[i++].slice(Math.min(indent+2,lines[i-1].length)));if(nested.length)blocks(li,nested,depth+1);list.append(li);}parent.append(list);continue;}
   if(i+1<lines.length&&line.includes('|')&&/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i+1])){const wrap=node('div'),table=node('table'),head=node('thead'),hr=node('tr'),cells=tableRow(line);wrap.className='markdown-table';for(const value of cells){const th=node('th');inline(th,value);hr.append(th);}head.append(hr);table.append(head);const body=node('tbody');i+=2;while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){const tr=node('tr'),values=tableRow(lines[i++]);for(let n=0;n<cells.length;n++){const td=node('td');inline(td,values[n]||'');tr.append(td);}body.append(tr);}table.append(body);wrap.append(table);parent.append(wrap);continue;}
   const paragraph=[];do{paragraph.push(lines[i++]);}while(i<lines.length&&lines[i].trim()&&!/^(#{1,6}\s|\s*>|\s*```|\s*~~~)/.test(lines[i])&&!listItem(lines[i]));const p=node('p');inline(p,paragraph.join('\n'));parent.append(p);
  }
 }
 function render(element,text){element.replaceChildren();blocks(element,String(text).replace(/\r\n?/g,'\n').split('\n'));for(const pre of element.querySelectorAll('pre')){const code=pre.querySelector('code');if(!code)continue;const copy=node('button','Copy code');copy.type='button';copy.className='copy-code';copy.onclick=async()=>{const value=code.textContent;try{if(navigator.clipboard&&isSecureContext)await navigator.clipboard.writeText(value);else{const input=node('textarea');input.value=value;input.style.position='fixed';input.style.opacity='0';document.body.append(input);input.select();const ok=document.execCommand('copy');input.remove();if(!ok)throw Error();}copy.textContent='Copied';}catch{copy.textContent='Copy failed';}};pre.after(copy);}}
 // Map an append boundary through the actual safe renderer, including delimiters
 // that only become formatting when a later preview closes them. The marker is
 // confined to detached DOM, never the displayed/copyable/model text.
 function appendBoundary(previous,current){
  const final=node('div');render(final,current);const plain=final.textContent;if(!current.startsWith(previous)||current===previous)return plain.length;
  // A fixed number of distinct, unbordered candidates bounds collision search.
  // Reject rendered collisions too: formatting can join otherwise separated glyphs.
  let marker=null;for(let n=0;n<8;n++){const candidate='\uE000'+n+'\uE001';if(!current.includes(candidate)&&!plain.includes(candidate)){marker=candidate;break;}}
  if(marker===null)return plain.length;
  const candidates=[previous.length];for(let at=previous.length-1;at>=0&&previous.length-at<=64&&/^[*_`~#[\]()!<>| \t\r\n]*$/.test(current.slice(at,previous.length));at--)candidates.push(at);
  const link=current.lastIndexOf('](',previous.length);if(link!==-1){let at=link+2,balance=1;while(at<current.length&&current[at]!=='\n'&&balance){if(current[at]==='(')balance++;else if(current[at]===')')balance--;at++;}if(!balance&&at>=previous.length)candidates.push(at);}
  // A boundary inside a hidden link destination or block delimiter has no DOM
  // position. Advance to the next syntax boundary, not into settled content.
  for(let at=previous.length+1;at<=current.length&&candidates.length<128;at++)if(/[)\]>*_`~\s]/.test(current[at-1]))candidates.push(at);
  candidates.push(current.length);const probe=node('div');
  for(const at of candidates){render(probe,current.slice(0,at)+marker+current.slice(at));const text=probe.textContent,index=text.indexOf(marker);if(index!==-1&&text.slice(0,index)+text.slice(index+marker.length)===plain)return index;}
  return plain.length;
 }
 return {render,appendBoundary,safeURL};
})();
