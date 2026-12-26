const decoded=new Map();
let lastViewList=null,lastViewIndex=-1,viewDirection=1;
let zoomMode='fit',manualZoom=null,quickZoomReturn=null,fitUsesResizeSetting=true;
let activeImage=null,lastImage=null,zoomTimer,cursorTimer,drag=null,panX=0,panY=0;
function viewScale(img,stage){
  if(manualZoom!==null)return manualZoom;
  if(zoomMode==='actual')return 1;
  const width=stage.clientWidth/img.naturalWidth,height=stage.clientHeight/img.naturalHeight;
  const scale=zoomMode==='width'?width:zoomMode==='height'?height:Math.min(width,height);
  if(!fitUsesResizeSetting)return scale;
  if(options.resizeMode==='reduce')return Math.min(1,scale);
  if(options.resizeMode==='enlarge')return Math.max(1,scale);
  return scale;
}
function resetViewZoom(mode=options.defaultZoom,useResizeSetting=true){
  zoomMode=mode;fitUsesResizeSetting=useResizeSetting;manualZoom=null;quickZoomReturn=null;panX=panY=0;
}
function zoomImage(mode){
  if(!viewing)return;
  const img=$('large'),stage=$('stage');if(!img.naturalWidth)return;
  if(mode==='in'||mode==='out'){
    manualZoom=Math.max(.02,Math.min(32,viewScale(img,stage)*(mode==='in'?1.25:.8)));
    quickZoomReturn=null;panX=panY=0;
  }else resetViewZoom(mode,false);
  sizeImage();
}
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
  $('navigator').hidden=true;
  lastViewList=null;lastViewIndex=-1;viewDirection=1;
  resetViewZoom();++largeVersion;releaseDecoded(new Set());activeImage=null;lastImage=null;
  const img=$('large');img.removeAttribute('src');img.hidden=true;$('viewError').textContent='';cancelZoomClick();
}
function sizeImage(){
  const img=$('large'),stage=$('stage');if(!img?.naturalWidth||!stage.clientWidth||!stage.clientHeight)return;
  const scale=viewScale(img,stage),width=img.naturalWidth*scale,height=img.naturalHeight*scale;
  img.style.width=width+'px';img.style.height=height+'px';
  img.style.imageRendering=options.showZoomPixels&&scale>1?'pixelated':'auto';
  const maxX=Math.max(0,(width-stage.clientWidth)/2),maxY=Math.max(0,(height-stage.clientHeight)/2);
  panX=Math.max(-maxX,Math.min(maxX,panX));panY=Math.max(-maxY,Math.min(maxY,panY));
  img.style.transform='translate(calc(-50% + '+panX+'px), calc(-50% + '+panY+'px))';
  updateNavigator(img,stage,scale,width,height);
}
function wrapImageIndex(index){
  const count=data.files.length;
  return (index%count+count)%count;
}
function loadLarge(direction=0){
  if(selected<0)return;
  $('navigator').hidden=true;
  const url=imgURL(selected),ver=++largeVersion,index=selected;
  if(direction)viewDirection=direction;
  else if(lastViewList!==data.id)viewDirection=1;
  else if(index!==lastViewIndex)viewDirection=Math.sign(index-lastViewIndex);
  lastViewList=data.id;lastViewIndex=index;
  const previous=activeImage;
  if(previous!==url){lastImage=previous;activeImage=url;if(options.resetZoom||!previous)resetViewZoom();else panX=panY=0;}
  cancelZoomClick();$('viewError').textContent='';
  let old=$('large');
  const cachedThumb=thumbs.get(index)?.src;
  const entry=getDecoded(url);
  if(!entry.img.complete || !entry.img.naturalWidth){
    const quick=new Image();quick.id='large';quick.alt='';quick.draggable=false;old.replaceWith(quick);
    if(options.instant && cachedThumb)quick.src=cachedThumb;else quick.hidden=true;
    sizeImage();
  }
  const offset=index+viewDirection;
  const ahead=options.wrapImages?wrapImageIndex(offset):offset;
  const next=options.prefetch&&ahead!==index&&ahead>=0&&ahead<data.files.length?imgURL(ahead):null;
  const keep=new Set([url,next,options.retain?lastImage:null]);
  releaseDecoded(keep);
  entry.ready.then(()=>{
    if(ver!==largeVersion||!viewing)return;
    const img=entry.img;old=$('large');
    if(old!==img){old.removeAttribute('id');img.id='large';old.replaceWith(img);}
    img.hidden=false;img.dataset.ready=url;sizeImage();slideReady(img);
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
  if(drag){panX+=(e.clientX-drag.x)*options.panSpeed;panY+=(e.clientY-drag.y)*options.panSpeed;if(Math.abs(e.clientX-drag.startX)+Math.abs(e.clientY-drag.startY)>3)drag.moved=true;drag.x=e.clientX;drag.y=e.clientY;sizeImage();}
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
    const img=$('large');if(!img.naturalWidth)return;
    if(manualZoom===null&&zoomMode==='actual'){
      const previous=quickZoomReturn;
      resetViewZoom(previous?.mode??(options.defaultZoom==='actual'?'fit':options.defaultZoom),previous?.useResizeSetting??true);
      manualZoom=previous?.scale??null;
    }else{
      const box=img.getBoundingClientRect(),previous={mode:zoomMode,scale:manualZoom,useResizeSetting:fitUsesResizeSetting};
      resetViewZoom('actual');quickZoomReturn=previous;
      panX=(.5-(e.clientX-box.left)/box.width)*img.naturalWidth;
      panY=(.5-(e.clientY-box.top)/box.height)*img.naturalHeight;
    }
    sizeImage();
  },240);
});
$('stage').addEventListener('pointercancel',()=>{drag=null;});
new ResizeObserver(sizeImage).observe($('stage'));
