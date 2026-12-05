'use strict';
let wheelRest=0,lastWheel=0,wheelDirection=0;
$('stage').addEventListener('wheel',event=>{
  if(viewing&&event.ctrlKey&&event.deltaY){event.preventDefault();zoomImage(event.deltaY<0?'in':'out');return;}
  if(!viewing||event.altKey||event.shiftKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
  event.preventDefault();
  const direction=Math.sign(event.deltaY),now=performance.now();
  if(now-lastWheel>160||direction!==wheelDirection)wheelRest=0;
  lastWheel=now;wheelDirection=direction;
  // Chromium supplies wheelDeltaY in notch units (120 per detent), including high-resolution fractions.
  const amount=Math.abs(event.wheelDeltaY||event.deltaY*(event.deltaMode===1?40:event.deltaMode===2?120:1));
  wheelRest+=amount;const ticks=Math.floor(wheelRest/120);
  if(ticks){wheelRest-=ticks*120;step(direction*ticks);}
},{passive:false});
function promptBoxLayout(text){
  if(typeof text!=='string'||!text.includes('"compositional_deconstruction"'))return null;
  let elements;
  try{elements=JSON.parse(text).compositional_deconstruction?.elements;}catch{}
  if(!Array.isArray(elements)){
    // Some stored encoder inputs omit the object braces but retain quoted fields and the elements array.
    const start=/"elements"\s*:\s*\[/.exec(text);
    if(!start)return null;
    elements=[];
    const tokens=/"(?:\\.|[^"\\])*"|\[|\]/g;
    tokens.lastIndex=start.index+start[0].length;
    let depth=1,end=tokens.lastIndex;
    for(let match;(match=tokens.exec(text));){
      if(match[0]==='[')depth++;
      if(match[0]===']'&&!--depth){end=match.index;break;}
    }
    const content=text.slice(start.index+start[0].length,end);
    const fields=/"(type|bbox|text|desc)"\s*:\s*("(?:\\.|[^"\\])*"|\[[\d.,\s-]+\])/g;
    let item;
    for(const match of content.matchAll(fields)){
      if(match[1]==='type'){item={};elements.push(item);}
      if(item){try{item[match[1]]=JSON.parse(match[2]);}catch{}}
    }
  }
  const boxes=elements.filter(e=>Array.isArray(e?.bbox)&&e.bbox.length===4&&
    e.bbox.every(n=>Number.isFinite(n)&&n>=0&&n<=1000)&&e.bbox[2]>e.bbox[0]&&e.bbox[3]>e.bbox[1])
    .map(e=>({pixel:e.bbox,name:e.type,text:e.text||e.desc,color:e.type==='text'?'cyan':'orange'}));
  return boxes.length?{kind:'Prompt',width:1000,height:1000,normalized:true,boxes}:null;
}
function renderDetails(m){
  const panel=$('boxMap'),root=panel.lastElementChild;root.replaceChildren();
  const layouts=(m.bbox||[]).map(entry=>entry.layout);
  if(!layouts.length){const layout=promptBoxLayout(m.positive);if(layout)layouts.push(layout);}
  for(const layout of layouts){
    if(!(layout.width>0&&layout.height>0))continue;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 '+layout.width+' '+layout.height);
    svg.setAttribute('aria-label',layout.kind+' BBox');svg.setAttribute('role','img');
    const colors={red:'#ff6565',blue:'#66b4ff',green:'#67df89',cyan:'#6ce3df',magenta:'#ed78db',orange:'#ffa65c',yellow:'#ffe168'};
    for(const box of layout.boxes){
      if(!box.pixel?.every(Number.isFinite)||box.pixel.length!==4)continue;
      const [x,y,x2,y2]=box.pixel,rect=document.createElementNS(svg.namespaceURI,'rect');
      for(const [attr,v] of Object.entries({x:Math.min(x,x2),y:Math.min(y,y2),width:Math.abs(x2-x),height:Math.abs(y2-y),stroke:colors[box.color]||'white'}))rect.setAttribute(attr,v);
      const title=document.createElementNS(svg.namespaceURI,'title');title.textContent=[box.color,box.name,box.text].filter(Boolean).join(' · ');rect.append(title);svg.append(rect);
    }
    if(svg.childElementCount){
      const figure=document.createElement('figure'),preview=document.createElement('img');
      if(layout.normalized){
        svg.setAttribute('preserveAspectRatio','none');
        preview.onload=()=>{figure.style.aspectRatio=preview.naturalWidth+'/'+preview.naturalHeight;};
      }
      preview.alt='';preview.loading='lazy';preview.src=imgURL(selected);
      figure.style.aspectRatio=layout.width+'/'+layout.height;figure.append(preview,svg);root.append(figure);
    }
  }
  panel.hidden=!root.childElementCount;
  const dl=$('photoFields');dl.replaceChildren();
  for(const [tag,value] of Object.entries(m.camera||{})){
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=tr(tag);dd.textContent=value;dl.append(dt,dd);
  }
  $('photoSection').hidden=!dl.childElementCount;
}
function setupSplitter(id,pane,sign){
  const grip=$(id),side=$(pane),key=pane+'Width';
  function width(n){
    const size=Math.round(Math.max(130,Math.min(innerWidth*.42,n)));
    side.style.width=size+'px';grip.setAttribute('aria-valuenow',size);return size;
  }
  const savedWidth=saved(key,null);if(savedWidth)width(savedWidth);
  let origin;
  grip.onpointerdown=e=>{if(e.button!==0)return;origin=[e.clientX,side.offsetWidth];grip.setPointerCapture(e.pointerId);e.preventDefault();};
  grip.onpointermove=e=>{if(origin)width(origin[1]+sign*(e.clientX-origin[0]));};
  grip.onlostpointercapture=()=>{if(origin)put(key,side.offsetWidth);origin=null;};
  grip.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){e.stopPropagation();e.preventDefault();put(key,width(side.offsetWidth+sign*(e.key==='ArrowRight'?10:-10)));}};
}
function setupOrdering(container,items,key,changed=()=>{}){
  let drag=null,ignoreClick=false;
  const group=target=>items().find(el=>el===target||el.contains(target));
  function move(from,to){
    if(!from||!to||from===to)return;
    const ordered=items(),a=ordered.indexOf(from),b=ordered.indexOf(to);
    if(a<b)to.after(from);else to.before(from);
    put(key,items().map(e=>e.dataset.orderId||e.id));
    changed(items());
  }
  function finish(){
    drag?.target?.classList.remove('reorderTarget');
    drag=null;
  }
  container.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.target.closest('.reorderHandle'))return;
    const source=group(e.target);
    if(source)drag={source,id:e.pointerId,x:e.clientX,y:e.clientY,active:false,target:null};
  });
  container.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    if(!(e.buttons&1)){finish();return;}
    if(!drag.active){
      if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
      drag.active=true;
      container.setPointerCapture(e.pointerId);
    }
    drag.target?.classList.remove('reorderTarget');
    const target=group(document.elementFromPoint(e.clientX,e.clientY));
    drag.target=target===drag.source?null:target;
    drag.target?.classList.add('reorderTarget');
  });
  container.addEventListener('pointerup',e=>{
    if(drag?.id!==e.pointerId)return;
    if(drag.active){
      move(drag.source,drag.target);
      ignoreClick=true;setTimeout(()=>{ignoreClick=false;},0);
    }
    finish();
  });
  container.addEventListener('pointercancel',finish);
  container.addEventListener('lostpointercapture',finish);
  container.addEventListener('click',e=>{
    if(ignoreClick){e.preventDefault();e.stopImmediatePropagation();}
  },true);
  container.addEventListener('dragstart',e=>{
    if(e.target.closest('.reorderHandle'))e.preventDefault();
  });
  container.addEventListener('keydown',e=>{
    const target=group(e.target);
    if(!target||!e.altKey||!e.shiftKey||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const list=items(),delta=['ArrowUp','ArrowLeft'].includes(e.key)?-1:1;move(target,list[list.indexOf(target)+delta]);
  });
}
async function setupDisplay(){
  const sections=()=>[...$('properties').children].filter(el=>el.matches('section,details')&&el.id!=='boxMap');
  for(const id of saved('sectionOrder',[])){
    const panel=sections().find(el=>el.id===id);if(panel)$('boxMap').before(panel);
  }
  for(const panel of sections()){
    const grip=panel.querySelector('summary,h3');if(grip){grip.classList.add('reorderHandle');grip.tabIndex=0;grip.title=loc('Drag to reorder','ドラッグで並べ替え');}
  }
  setupOrdering($('properties'),sections,'sectionOrder');
  setupOrdering($('tabs'),()=>[...$('tabs').querySelectorAll('[role=tab]')],'tabOrder',ordered=>{
    const first=ordered.find(tab=>['tree','fav'].includes(tab.dataset.orderId));
    const treeFirst=first?.dataset.orderId==='tree';put('treeFirst',treeFirst);$('treeFirst').checked=treeFirst;
  });
  setupOrdering($('sidebody'),()=>[...$('sidebody').querySelectorAll('.sideRow[data-order-id]')],'favoriteOrder');
  setupSplitter('splitLeft','sidebar',1);setupSplitter('splitRight','properties',-1);
  $('treeFirst').checked=saved('treeFirst',true);
  $('treeFirst').onchange=()=>{put('treeFirst',$('treeFirst').checked);const first=$('treeFirst').checked?'tree':'fav';put('tabOrder',[first,...saved('tabOrder',[]).filter(id=>id!==first)]);sideTab=$('treeFirst').checked?'tree':'fav';renderSide(true);};
  $('uiLanguage').value=language;
  $('uiLanguage').onchange=async()=>{saveSession();localStorage.setItem('language',$('uiLanguage').value);await api.setSystemOption('language',$('uiLanguage').value);};
  const prefs=await api.systemOptions();
  for(const k of ['resident','loginStart','outputColor','rendererMode']){
    const input=$(k),check=input.type==='checkbox';
    if(check)input.checked=prefs[k];else input.value=prefs[k];
    input.onchange=async()=>{try{await api.setSystemOption(k,check?input.checked:input.value);}catch(e){if(check)input.checked=!input.checked;failure(e);}};
  }
  $('associate').onclick=()=>api.associate([...fileTypes]).catch(failure);
  api.onOpenImage(async file=>{await openPath(file);if(data?.focus)enterView();});
}
