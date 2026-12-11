'use strict';
window.AugmentMemoryMap=(()=>{
 const instances=new Set(),brightness={database:.09,sessions:.12,cortex:.46,unfinished:.68,core:1,soul:1,augment:1,foreground:1};
 function hash(s){let h=2166136261;for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;h=Math.imul(h,0x846ca68b);h^=h>>>16;return h>>>0;}
 function position(point){const h=hash(point.id),u=hash(point.id+'a')/4294967296,v=hash(point.id+'b')/4294967296,w=hash(point.id+'c')/4294967296,z=2*u-1,a=v*Math.PI*2,r=.32+.67*Math.cbrt(w),q=Math.sqrt(1-z*z);return [r*q*Math.cos(a)*1.12,r*z*.87,r*q*Math.sin(a)];}
 function geometry(points){const vertices=[],lines=[],edges=[],groups=new Map(),adjacency=points.map(()=>[]);for(const [index,p]of points.entries()){const v=[...position(p),brightness[p.layer]??.2,hash(p.id)/4294967296];vertices.push(...v);const key=p.layer+(['database','sessions'].includes(p.layer)?':'+(p.date||p.id):'');if(!groups.has(key))groups.set(key,[]);groups.get(key).push({v,index});}
  for(const group of groups.values()){for(let i=0;i<group.length;i++){const {v:a,index:from}=group[i],degree=Math.min(group.length-1,a[3]<.2?1:a[3]<.6?4:6);for(let j=0;j<degree;j++){let n=(Math.floor(a[4]*4294967296)+Math.imul(j+1,2654435761))>>>0;n%=group.length;if(n===i)n=(n+1)%group.length;const {v:b,index:to}=group[n];lines.push(...a,...b);edges.push([from,to]);adjacency[from].push(to);adjacency[to].push(from);}}}return {ids:points.map(p=>p.id),vertices:new Float32Array(vertices),lines:new Float32Array(lines),edges,adjacency};
 }
 // Bounded wall-clock scheduler. Signals follow only the rendered topology;
 // neither frame count nor graph size determines firing rate. No memory-use claim.
 function signals(graph,random=Math.random){const live=[],flashes=[],limit=160;let working=false,started=0,next=0,spawned=0,arrived=0,branched=0;
  const choose=list=>list[Math.floor(random()*list.length)];
  function launch(from,to,now,hops=0){if(live.length>=limit)return;live.push({from,to,start:now,duration:420+random()*1100,hops});spawned++;}
  function root(now){if(graph.edges.length){const edge=choose(graph.edges);if(random()<.5)launch(edge[0],edge[1],now);else launch(edge[1],edge[0],now);}}
  function setWorking(value,now){if(value&&!working){started=now;next=now+180;for(let i=0;i<5;i++)root(now+random()*65);}working=value;}
  function advance(now,reduced=false){if(reduced){live.length=0;flashes.length=0;next=now+200;return;}
   const ramp=Math.min(1,Math.max(0,(now-started)/18000));
   for(let i=live.length-1;i>=0;i--){const p=live[i];if(now<p.start+p.duration)continue;live.splice(i,1);arrived++;if(flashes.length<limit)flashes.push({node:p.to,start:p.start+p.duration});
    if(working&&p.hops<4&&random()<.22+ramp*.64){const candidates=[...new Set(graph.adjacency[p.to])].filter(n=>n!==p.from);const count=Math.min(candidates.length,random()<.25+ramp*.55?2:1);for(let j=0;j<count;j++){const to=choose(candidates);candidates.splice(candidates.indexOf(to),1);launch(p.to,to,now,p.hops+1);branched++;}}}
   for(let i=flashes.length-1;i>=0;i--)if(now-flashes[i].start>420)flashes.splice(i,1);
   if(working&&now>=next){root(now);next=now+(1000/(3+27*ramp))*(.55+random()*.9);}
  }
  return {setWorking,advance,live,flashes,replace(nextGraph){const empty=!graph.edges.length,index=new Map(nextGraph.ids.map((id,i)=>[id,i]));for(let i=live.length-1;i>=0;i--){const p=live[i],from=index.get(graph.ids[p.from]),to=index.get(graph.ids[p.to]);if(from===undefined||to===undefined||!nextGraph.adjacency[from].includes(to))live.splice(i,1);else{p.from=from;p.to=to;}}for(let i=flashes.length-1;i>=0;i--){const node=index.get(graph.ids[flashes[i].node]);if(node===undefined)flashes.splice(i,1);else flashes[i].node=node;}graph=nextGraph;if(empty&&working)for(let i=0;i<5;i++)root(performance.now()+random()*65);},stats:()=>({signals:live.length,flashes:flashes.length,spawned,arrived,branched,signalLimit:limit,workAge:working?Math.max(0,performance.now()-started):0}),reset(){live.length=0;flashes.length=0;}};
 }
 function mount(canvas,software=false,view={}){if(canvas.__memoryMap)return canvas.__memoryMap;
  let gl=null;try{if(!software)gl=canvas.getContext('webgl',{alpha:false,antialias:true,powerPreference:'high-performance',preserveDrawingBuffer:false});}catch{}
  const context=gl?null:canvas.getContext('2d'),motion=matchMedia('(prefers-reduced-motion: reduce)');let points=[],revision='',buffers=[],program,frame=0,angle=0,last=0,raf=0,pulse=-10000,polling=false,disposed=false,visible=true,working=false,activityPolling=false,activityEpoch=0,data=geometry([]),flow=signals(data),color=[.09,.61,.67],renderScale=1,slowFrames=0,fastFrames=0,frameInterval=0,cpuSubmitMs=0;
  const full=canvas.closest('.memory-map-fullscreen'), $=id=>document.getElementById(id);
  const controls=new AbortController(), on=(element,type,fn)=>element.addEventListener(type,fn,{signal:controls.signal});
  const names={soul:'Soul',augment:'Augment',core:'Core',foreground:'Foreground',unfinished:'Unfinished',sessions:'Sessions',database:'Database',cortex:'Cortex'};
  // Context loss leaves a canvas unable to switch to 2D. Retire its listeners and
  // buffers before replacing just the surface, never the surrounding dock.
  if(gl)on(canvas,'webglcontextlost',()=>{
   if(disposed)return;
   const replacement=canvas.cloneNode(false), focused=document.activeElement===canvas;
   instance.dispose();canvas.replaceWith(replacement);
   mount(replacement,true,{angle,paused,layer});if(focused)replacement.focus({preventScroll:true});
  });
  const status=document.createElement('div');status.className='map-error';status.role='status';status.hidden=true;
  canvas.after(status);
  let source=[], layer=view.layer||'', paused=!!view.paused, drag=null;angle=view.angle||0;
  const light=(navigator.hardwareConcurrency||8)<=4||(navigator.deviceMemory||8)<=2;
  if(light)renderScale=.75;
  function ink(){if(!raf&&!disposed&&!document.hidden&&visible&&canvas.isConnected)raf=requestAnimationFrame(tick);}
  function message(text){status.hidden=!text;if(status.textContent!==text)status.textContent=text;}
  function compose(){
   if(layer&&!source.some(p=>p.layer===layer))layer='';
   points=layer?source.filter(p=>p.layer===layer):source;
   upload();
   if(full){
    const counts=new Map([['',source.length]]);
    for(const p of source)counts.set(p.layer,(counts.get(p.layer)||0)+1);
    const active=document.activeElement, row=$('layers');
    const buttons=[...counts].map(([key,n])=>{
     const item=document.createElement('button');item.dataset.layer=key;
     item.setAttribute('aria-pressed',String(layer===key));
     item.textContent=(key?names[key]||key:'All')+' · '+n.toLocaleString();
     return item;
    });
    row.replaceChildren(...buttons);
    if(active?.dataset.layer!==undefined)buttons.find(b=>b.dataset.layer===layer)?.focus({preventScroll:true});
    $('map-count').textContent=(names[layer]||'All layers')+' · '+points.length.toLocaleString()+(points.length===1?' point':' points');
   }
   ink();
  }
  function spinState(){
   if(full){$('spin').hidden=motion.matches;$('spin').textContent=paused?'Resume rotation':'Pause rotation';}
   last=0;ink();
  }
  if(full){
   on($('layers'),'click',e=>{const key=e.target.dataset.layer;if(key!==undefined&&layer!==key){layer=key;compose();}});
   on($('about-map'),'click',()=>$('legend').showModal());
   on($('spin'),'click',()=>{paused=!paused;spinState();});
   const turn=delta=>{paused=true;angle+=delta;spinState();};
   on($('turn-left'),'click',()=>turn(-.25));on($('turn-right'),'click',()=>turn(.25));
   on(canvas,'keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();turn(e.key==='ArrowLeft'?-.12:.12);}});
   on(canvas,'pointerdown',e=>{if(!e.isPrimary||e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,angle};});
   on(canvas,'pointermove',e=>{if(drag?.id!==e.pointerId)return;angle=drag.angle+(e.clientX-drag.x)*.008;turn(0);});
   on(canvas,'lostpointercapture',()=>{drag=null;});
   on(motion,'change',spinState);spinState();
  }
  // One fixed streaming buffer for short tails, heads and endpoint flashes.
  const stream=new Float32Array(160*22*5);let lineCount=0,pointCount=0;
  if(gl){const shader=(kind,source)=>{const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('Memory renderer shader unavailable');return s;};
   program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,`attribute vec3 aPosition;attribute float aLight;attribute float aSeed;uniform float uAngle,uTime,uAspect,uSize,uPulse;uniform mediump float uPoints,uSignal;varying float vLight;varying float vCoverage;void main(){float c=cos(uAngle),s=sin(uAngle);vec3 p=vec3(c*aPosition.x+s*aPosition.z,aPosition.y,-s*aPosition.x+c*aPosition.z);float t=.23;p.yz=mat2(cos(t),-sin(t),sin(t),cos(t))*p.yz;float depth=2.9-p.z;gl_Position=vec4(p.x*2.35/uAspect*min(1.,uAspect),p.y*2.35*min(1.,uAspect),0.,depth);gl_PointSize=uSize*(.35+aLight*2.4)*(2.9/depth);vCoverage=min(1.,gl_PointSize*gl_PointSize);float wave=.86+.14*sin(uTime*.8+aSeed*30.);float dist=(length(aPosition)-uPulse)*9.;float ripple=exp(-dist*dist);vLight=mix(aLight*wave+ripple*.43,aLight,uSignal);}`));
   gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`precision mediump float;uniform vec3 uColor;uniform float uPoints,uGlow,uDensity,uResolutionScale,uSignal;varying float vLight;varying float vCoverage;void main(){float alpha;if(uPoints>.5){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;alpha=pow(1.-r,uGlow>.5?2.:.65)*vLight*vCoverage*(uGlow>.5?.23:.88);}else alpha=vLight*mix(.09,.95,uSignal)*mix(uDensity,1.,max(uSignal,smoothstep(.55,.9,vLight)))*uResolutionScale;gl_FragColor=vec4(uColor,alpha);}`));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Memory renderer link unavailable');gl.useProgram(program);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE);buffers=[gl.createBuffer(),gl.createBuffer(),gl.createBuffer()];gl.bindBuffer(gl.ARRAY_BUFFER,buffers[2]);gl.bufferData(gl.ARRAY_BUFFER,stream.byteLength,gl.DYNAMIC_DRAW);
  }
  function upload(){data=geometry(points);flow.replace(data);if(gl){for(let i=0;i<2;i++){gl.bindBuffer(gl.ARRAY_BUFFER,buffers[i]);gl.bufferData(gl.ARRAY_BUFFER,i?data.lines:data.vertices,gl.STATIC_DRAW);}}}
  function accent(value){if(!/^#[0-9a-f]{6}$/i.test(value))return;color=[1,3,5].map(i=>parseInt(value.slice(i,i+2),16)/255);if(canvas.style.getPropertyValue('--memory-accent')!==value){canvas.style.setProperty('--memory-accent',value);if(full)full.style.setProperty('--orange',value);last=0;ink();}}
  function setWorking(value){if(working!==value){last=0;ink();}working=value;flow.setWorking(value,performance.now());}
  // Read admitted foreground turns only; background skill review is not owner work.
  async function activity(){if(activityPolling||disposed||document.hidden||!canvas.isConnected||!visible)return;activityPolling=true;const epoch=activityEpoch;try{const response=await fetch('/api/memory-map/activity');if(!response.ok)throw Error('Activity unavailable');const state=await response.json();if(epoch===activityEpoch)setWorking(state.working===true);}catch{if(epoch===activityEpoch)setWorking(false);}finally{activityPolling=false;}}
  async function refresh(){
   if(polling||disposed||document.hidden||!canvas.isConnected||!visible)return;
   polling=true;
   try{
    const [response,presentation]=await Promise.all([fetch('/api/memory-map'),fetch('/api/presentation')]);
    if(disposed)return;
    if(!response.ok){
     if(revision){revision='';source=[];compose();}
     if(full)$('map-count').textContent='Unavailable';
     message(response.status===403?'Memory Map is outside the current filesystem scope.':response.status===401?'Sign in again to see the map.':'Map unavailable. Retrying…');return;
    }
    const next=await response.json(),skin=presentation.ok?await presentation.json():null;
    if(disposed)return;
    if(skin)accent(skin.accent);
    if(next.revision!==revision){source=next.points;revision=next.revision;compose();}
    message(source.length?'':'No entries to map yet.');
   }catch{message('Connection lost · retrying…');}finally{polling=false;}
  }
  function signalVertices(now){let offset=0;const vertex=(from,to,t,light)=>{for(let k=0;k<3;k++)stream[offset++]=data.vertices[from*5+k]*(1-t)+data.vertices[to*5+k]*t;stream[offset++]=light;stream[offset++]=0;};
   for(const p of flow.live){const t=(now-p.start)/p.duration;if(t<0)continue;for(let j=0;j<9;j++){const a=t-(9-j)*.018,b=t-(8-j)*.018;if(b<=0)continue;vertex(p.from,p.to,Math.max(0,a),((j+1)/9)**2*.9);vertex(p.from,p.to,Math.max(0,b),((j+1)/9)**2*.9);}}
   lineCount=offset/5;
   for(const p of flow.live){const t=(now-p.start)/p.duration;if(t>=0)vertex(p.from,p.to,t,1.15);}
   for(const p of flow.flashes)vertex(p.node,p.node,0,Math.max(0,1-(now-p.start)/420)*1.25);
   pointCount=offset/5-lineCount;return offset;
  }
  function draw(now){if(disposed||document.hidden||!visible||!canvas.isConnected)return;const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;const submitted=performance.now(),dpr=Math.min(devicePixelRatio||1,2)*renderScale,w=Math.round(rect.width*dpr),h=Math.round(rect.height*dpr);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}const elapsed=last?Math.min(now-last,1000):0;last=now;if(!paused&&!motion.matches&&(full||working))angle+=elapsed*.000045;frame++;flow.advance(now,motion.matches);const used=signalVertices(now);
   const wave=motion.matches?-10:(now-pulse)/1800;
   if(gl){gl.viewport(0,0,w,h);gl.clearColor(.008,.012,.019,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.useProgram(program);const f=(name,value)=>gl.uniform1f(gl.getUniformLocation(program,name),value);f('uAngle',angle);f('uTime',motion.matches?0:now/1000);f('uPulse',wave);f('uSignal',0);f('uAspect',w/h);f('uResolutionScale',renderScale);f('uDensity',1/Math.sqrt(Math.max(1,points.length/800)));gl.uniform3fv(gl.getUniformLocation(program,'uColor'),color);
    const bind=i=>{gl.bindBuffer(gl.ARRAY_BUFFER,buffers[i]);for(const [name,size,offset]of [['aPosition',3,0],['aLight',1,12],['aSeed',1,16]]){const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,20,offset);}};
    bind(1);f('uPoints',0);gl.drawArrays(gl.LINES,0,data.lines.length/5);bind(0);f('uPoints',1);f('uGlow',1);f('uSize',11*dpr);gl.drawArrays(gl.POINTS,0,points.length);f('uGlow',0);f('uSize',2*dpr);gl.drawArrays(gl.POINTS,0,points.length);
    if(used){bind(2);gl.bufferSubData(gl.ARRAY_BUFFER,0,stream.subarray(0,used));f('uSignal',1);f('uPoints',0);gl.drawArrays(gl.LINES,0,lineCount);f('uPoints',1);f('uGlow',1);f('uSize',10*dpr);gl.drawArrays(gl.POINTS,lineCount,pointCount);f('uGlow',0);f('uSize',3*dpr);gl.drawArrays(gl.POINTS,lineCount,pointCount);}
   }else if(context){context.fillStyle='#020305';context.fillRect(0,0,w,h);const c=Math.cos(angle),s=Math.sin(angle),project=v=>{const x=c*v[0]+s*v[2],z=-s*v[0]+c*v[2],scale=Math.min(w,h)*.8/(2.9-z);return [w/2+x*scale,h/2-v[1]*scale];},rgb=color.map(v=>Math.round(v*255)).join(',');context.strokeStyle='rgba('+rgb+',.06)';context.beginPath();for(let i=0;i<data.lines.length;i+=10){const a=project(data.lines.subarray(i,i+3)),b=project(data.lines.subarray(i+5,i+8));context.moveTo(...a);context.lineTo(...b);}context.stroke();for(let i=0;i<data.vertices.length;i+=5){const v=data.vertices.subarray(i,i+5),p=project(v);context.fillStyle='rgba('+rgb+','+Math.min(1,v[3])+')';context.beginPath();context.arc(p[0],p[1],v[3]*1.4+.5,0,Math.PI*2);context.fill();}
    context.lineWidth=1.6*dpr;for(let i=0;i<lineCount*5;i+=10){context.strokeStyle='rgba('+rgb+','+Math.min(1,stream[i+3])+')';context.beginPath();context.moveTo(...project(stream.subarray(i,i+3)));context.lineTo(...project(stream.subarray(i+5,i+8)));context.stroke();}for(let i=lineCount*5;i<used;i+=5){const p=project(stream.subarray(i,i+3));context.fillStyle='rgba('+rgb+','+Math.min(1,stream[i+3])+')';context.shadowColor='rgb('+rgb+')';context.shadowBlur=7*dpr;context.beginPath();context.arc(p[0],p[1],(1+stream[i+3])*dpr,0,Math.PI*2);context.fill();}context.shadowBlur=0;
    if(wave>=0&&wave<1.6){context.strokeStyle='rgba('+rgb+','+(.7*(1-wave/1.6))+')';context.lineWidth=3*dpr;context.beginPath();context.arc(w/2,h/2,wave*Math.min(w,h)*.35,0,Math.PI*2);context.stroke();}}
   cpuSubmitMs=performance.now()-submitted;
  }
  function tick(now){
   raf=0;if(disposed||document.hidden||!visible||!canvas.isConnected)return;
   const moving=!motion.matches&&points.length&&(working||now-pulse<1900||full&&!paused);
   const gap=working||drag?0:light?48:30;
   if(!moving||!last||now-last>=gap){
    if(last&&moving){frameInterval=now-last;
     if(frameInterval>90){fastFrames=0;if(++slowFrames>=2){renderScale=Math.max(.5,renderScale*.72);slowFrames=0;}}
     else if(frameInterval<60){slowFrames=0;if(++fastFrames>=120){renderScale=Math.min(light?.75:1,renderScale*1.12);fastFrames=0;}}
    }
    draw(now);
   }
   if(moving)ink();
  }
  function resume(){last=0;if(raf)cancelAnimationFrame(raf);raf=0;if(document.hidden||!visible||!canvas.isConnected){setWorking(false);flow.reset();}else{refresh();activity();raf=requestAnimationFrame(tick);}}
  const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('augment-memory-map'):null;const ripple=()=>{pulse=performance.now();resume();};const admission=()=>{if(disposed||document.hidden||!visible||!canvas.isConnected)return;activityEpoch++;setWorking(true);void activity();};if(channel)channel.onmessage=e=>e.data==='admitted'?admission():ripple();const search=()=>{ripple();channel?.postMessage(1);};document.addEventListener('augment-memory-admitted',admission);document.addEventListener('augment-memory-search',search);document.addEventListener('visibilitychange',resume);document.addEventListener('augment-dock-layout',resume);motion.addEventListener('change',resume);
  const resize=new ResizeObserver(resume);resize.observe(canvas);const intersection=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;resume();});intersection.observe(canvas);
  const timer=setInterval(refresh,5000),activityTimer=setInterval(()=>{if(working||performance.now()-lastPoll>=1600){lastPoll=performance.now();void activity();}},320);let lastPoll=0;const instance={refresh,pulse:search,stats:()=>({points:points.length,vertices:data.vertices.length/5,edges:data.lines.length/10,frames:frame,angle,revision,working,...flow.stats(),gpu:!!gl,renderScale,frameInterval,cpuSubmitMs,backingSize:[canvas.width,canvas.height],pulseAge:performance.now()-pulse,visible,running:!!raf,reduced:motion.matches,color:[...color]}),dispose(){disposed=true;controls.abort();status.remove();clearInterval(timer);clearInterval(activityTimer);cancelAnimationFrame(raf);resize.disconnect();intersection.disconnect();channel?.close();document.removeEventListener('augment-memory-admitted',admission);document.removeEventListener('augment-memory-search',search);document.removeEventListener('visibilitychange',resume);document.removeEventListener('augment-dock-layout',resume);motion.removeEventListener('change',resume);if(gl){buffers.forEach(b=>gl.deleteBuffer(b));gl.deleteProgram(program);}instances.delete(instance);delete canvas.__memoryMap;}};canvas.__memoryMap=instance;instances.add(instance);resume();
  if(gl?.isContextLost())queueMicrotask(()=>{if(!disposed)canvas.dispatchEvent(new Event('webglcontextlost'));});
  return instance;
 }
 function admitted(){document.dispatchEvent(new Event('augment-memory-admitted'));if(typeof BroadcastChannel==='function'){const channel=new BroadcastChannel('augment-memory-map');channel.postMessage('admitted');channel.close();}}
 document.addEventListener('DOMContentLoaded',()=>{for(const canvas of document.querySelectorAll('canvas[data-memory-map]'))mount(canvas);});
 return {mount,position,geometry,signals,admitted,instances};
})();
