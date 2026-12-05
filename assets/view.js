const decoded=new Map();
let lastViewList=null,lastViewIndex=-1,viewDirection=1;
let manualZoom=null,panLocked=false;
function zoomImage(mode){
  if(!viewing)return;
  const img=$('large'),stage=$('stage');if(!img.naturalWidth)return;
  const fit=Math.min(stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight,options.reduce?1:Infinity);
  const now=manualZoom|| (actual?1:fit);
  manualZoom=mode==='fit'?null:mode==='width'?stage.clientWidth/img.naturalWidth:mode==='height'?stage.clientHeight/img.naturalHeight:mode==='actual'?1:Math.max(.02,Math.min(32,now*(mode==='in'?1.25:.8)));
  actual=manualZoom!==null;panX=panY=0;sizeImage();
}
let activeImage=null,lastImage=null,actual=false,zoomTimer,cursorTimer,drag=null,panX=0,panY=0;
function getDecoded(url){
  let entry=decoded.get(url);
  if(!entry){
    const img=new Image();img.draggable=false;img.alt='';img.src=url;
    entry={img,ready:img.decode()};decoded.set(url,entry);
    entry.ready.catch(()=>{if(decoded.get(url)===entry)decoded.delete(url);});
  }
  return entry;
}
function releaseDecoded(keep){
  for(const [key,entry] of decoded)if(!keep.has(key)){
    decoded.delete(key);
    if(!entry.img.complete && entry.img!==$('large'))entry.img.removeAttribute('src');
  }
}
function clearLarge(){
  lastViewList=null;lastViewIndex=-1;viewDirection=1;
  manualZoom=null;++largeVersion;releaseDecoded(new Set());activeImage=null;lastImage=null;actual=options.defaultZoom==='actual';panX=panY=0;
  const img=$('large');img.removeAttribute('src');img.hidden=true;$('viewError').textContent='';cancelZoomClick();
}
function sizeImage(){
  const img=$('large'),stage=$('stage');if(!img || !stage.clientWidth)return;
  img.style.width=manualZoom?img.naturalWidth*manualZoom+'px':actual?'auto':'100%';img.style.height=manualZoom?img.naturalHeight*manualZoom+'px':actual?'auto':'100%';
  img.style.objectFit=!manualZoom&&options.reduce?'scale-down':'contain';
  const maxX=Math.max(0,(img.naturalWidth*(manualZoom||1)-stage.clientWidth)/2),maxY=Math.max(0,(img.naturalHeight*(manualZoom||1)-stage.clientHeight)/2);
  panX=Math.max(-maxX,Math.min(maxX,panX));panY=Math.max(-maxY,Math.min(maxY,panY));
  img.style.transform='translate(calc(-50% + '+(actual?panX:0)+'px), calc(-50% + '+(actual?panY:0)+'px))';
}
function loadLarge(){
  if(selected<0)return;
  const url=imgURL(selected),ver=++largeVersion,index=selected;
  if(lastViewList!==data.id)viewDirection=1;
  else if(index!==lastViewIndex)viewDirection=Math.sign(index-lastViewIndex);
  lastViewList=data.id;lastViewIndex=index;
  const previous=activeImage;
  if(previous!==url){lastImage=previous;activeImage=url;if(options.resetZoom || !previous){actual=options.defaultZoom==='actual';manualZoom=null;}if(!panLocked)panX=panY=0;}
  cancelZoomClick();$('viewError').textContent='';
  let old=$('large');
  const cachedThumb=thumbs.get(index)?.src;
  const entry=getDecoded(url);
  if(!entry.img.complete || !entry.img.naturalWidth){
    const quick=new Image();quick.id='large';quick.alt='';quick.draggable=false;old.replaceWith(quick);
    if(options.instant && cachedThumb)quick.src=cachedThumb;else quick.hidden=true;
    sizeImage();
  }
  const ahead=index+viewDirection;
  const next=options.prefetch&&ahead>=0&&ahead<data.files.length?imgURL(ahead):null;
  const keep=new Set([url,next,options.retain?lastImage:null]);
  releaseDecoded(keep);
  entry.ready.then(()=>{
    if(ver!==largeVersion||!viewing)return;
    const img=entry.img;old=$('large');
    if(old!==img){old.removeAttribute('id');img.id='large';old.replaceWith(img);}
    img.hidden=false;sizeImage();img.dataset.ready=url;slideReady(img);
    if($('dim')){$('dim').textContent=img.naturalWidth+' × '+img.naturalHeight;updateStatus();}
    if(next)getDecoded(next);
  }).catch(()=>{if(ver===largeVersion){stopSlides();$('viewError').textContent=tr('この画像を表示できません');}});
}
function cancelZoomClick(){clearTimeout(zoomTimer);}
function cursorMovement(){
  $('stage').classList.remove('idle');clearTimeout(cursorTimer);
  if(options.hideCursor)cursorTimer=setTimeout(()=>$('stage').classList.add('idle'),1300);
}
$('stage').addEventListener('pointermove',e=>{
  cursorMovement();
  if(drag && actual){panX+=e.clientX-drag.x;panY+=e.clientY-drag.y;if(Math.abs(e.clientX-drag.startX)+Math.abs(e.clientY-drag.startY)>3)drag.moved=true;drag.x=e.clientX;drag.y=e.clientY;sizeImage();}
});
$('stage').addEventListener('pointerdown',e=>{
  if(e.button!==0 || e.target.closest('button'))return;
  drag={x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false};$('stage').setPointerCapture(e.pointerId);
});
$('stage').addEventListener('pointerup',e=>{
  if(e.button!==0 || !drag)return;
  const moved=drag.moved;drag=null;
  if(moved||!options.clickZoom)return;
  cancelZoomClick();zoomTimer=setTimeout(()=>{
    if(!viewing)return;
    const img=$('large'),r=$('stage').getBoundingClientRect();
    const factor=Math.min(options.reduce?1:Infinity,r.width/img.naturalWidth,r.height/img.naturalHeight)||1;
    manualZoom=null;actual=!actual;
    panX=(r.left+r.width/2-e.clientX)/factor;panY=(r.top+r.height/2-e.clientY)/factor;sizeImage();
  },240);
});
$('stage').addEventListener('pointercancel',()=>{drag=null;});
new ResizeObserver(sizeImage).observe($('stage'));
