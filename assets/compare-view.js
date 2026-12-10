'use strict';
const {images,ja}=window.compareData;
const label=(en,jp)=>ja?jp:en;
document.documentElement.lang=ja?'ja':'en';
const grid=document.getElementById('grid');
const zoomIn=document.getElementById('zoomIn'),zoomOut=document.getElementById('zoomOut');
const fit=document.getElementById('fit'),zoom=document.getElementById('zoom');
let scale=100;
document.getElementById('count').textContent=images.length+label(' images',' 枚');
zoomIn.setAttribute('aria-label',label('Zoom in','拡大'));
zoomOut.setAttribute('aria-label',label('Zoom out','縮小'));
fit.textContent=label('Fit','全体表示');
zoomIn.title=label('Zoom in (+ or wheel up)','拡大（+ またはホイール上）');
zoomOut.title=label('Zoom out (− or wheel down)','縮小（− またはホイール下）');
fit.title=label('Fit (0)','全体表示（0）');
grid.style.setProperty('--columns',images.length===2||images.length===4?2:3);
grid.classList.toggle('singleRow',images.length<=3);

function comparisonPane(row,index){
  const pane=document.createElement('section');
  const frame=document.createElement('div'),surface=document.createElement('div');
  const image=document.createElement('img');
  frame.className='frame';
  surface.className='surface';
  image.alt=row.name;
  image.loading='lazy';
  image.decoding='async';
  image.draggable=false;
  const controls=document.createElement('div'),caption=document.createElement('span');
  controls.className='controls';
  caption.className='name';
  caption.textContent=row.name;
  image.addEventListener('load',()=>{
    caption.textContent=[row.name,image.naturalWidth+' × '+image.naturalHeight,
      row.bytes===null?'':row.bytes.toLocaleString(document.documentElement.lang)+' B'].filter(Boolean).join('　');
  });
  image.addEventListener('error',()=>{surface.textContent=label('Could not load image','画像を読み込めません');});
  image.src='/compare-image/'+index;
  surface.append(image);
  frame.append(surface);
  controls.append(caption);
  let turns=0;
  for(const [symbol,text,delta] of [['↶',label('Rotate left','左に90°回転'),-1],['↷',label('Rotate right','右に90°回転'),1]]){
    const control=document.createElement('button');
    control.type='button';
    control.textContent=symbol;
    control.title=text;
    control.setAttribute('aria-label',row.name+' · '+text);
    control.onclick=()=>{
      turns=(turns+delta+4)%4;
      image.classList.toggle('quarterTurn',Boolean(turns%2));
      image.style.transform='rotate('+turns*90+'deg)';
    };
    controls.append(control);
  }
  frame.addEventListener('wheel',event=>{
    if(event.shiftKey||event.altKey||event.metaKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    event.preventDefault();
    setZoom(scale+(event.deltaY<0?25:-25));
  },{passive:false});
  pane.append(frame,controls);
  return pane;
}
const panes=images.map(comparisonPane);
grid.replaceChildren(...panes);
const frames=panes.map(pane=>pane.firstElementChild);
function setZoom(value){
  const positions=frames.map(frame=>[(frame.scrollLeft+frame.clientWidth/2)/frame.scrollWidth,
    (frame.scrollTop+frame.clientHeight/2)/frame.scrollHeight]);
  scale=Math.max(25,Math.min(400,value));
  grid.style.setProperty('--zoom',scale+'%');
  zoom.textContent=scale+'%';
  zoomIn.disabled=scale===400;
  zoomOut.disabled=scale===25;
  for(const [i,frame] of frames.entries()){
    frame.toggleAttribute('data-small',scale<100);
    frame.scrollLeft=positions[i][0]*frame.scrollWidth-frame.clientWidth/2;
    frame.scrollTop=positions[i][1]*frame.scrollHeight-frame.clientHeight/2;
  }
}
zoomIn.onclick=()=>setZoom(scale+25);
zoomOut.onclick=()=>setZoom(scale-25);
fit.onclick=()=>setZoom(100);
document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.altKey||event.metaKey)return;
  switch(event.key){
    case '+': case '=': zoomIn.click(); break;
    case '-': zoomOut.click(); break;
    case '0': case '*': fit.click(); break;
    default: return;
  }
  event.preventDefault();
});
setZoom(100);
