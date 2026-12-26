'use strict';
const newTypes=['tiff','tga','ico'],codecTypes=['heic','jxl','jp2'];
const knownTypes=['png','jpeg','webp','gif','bmp','avif','psd','psp','raw',...newTypes,...codecTypes];
const standardTypes=knownTypes.slice(0,5);
const fileTypes=new Set(saved('fileTypes',knownTypes.filter(f=>f!=='psp'&&f!=='raw'&&!codecTypes.includes(f))).filter(f=>knownTypes.includes(f)));
if(!saved('formatsExpanded',false)){
  for(const f of newTypes)fileTypes.add(f);
  put('fileTypes',[...fileTypes]);put('formatsExpanded',true);
}
let batchScope='',batchAnchor=null,batchIndices=new Set(),batchEntries=new Set();
function batchHas(i){return batchScope===data?.id&&batchIndices.has(i);}
function allItems(){const entries=Array.from($('folderEntries').children,b=>b.dataset.path);return [...entries.slice(0,folderCount),...data.visible.keys(),...entries.slice(folderCount)];}
function selectedIds(){return viewing?[data.visible[selected]?.index].filter(Number.isInteger):batchScope!==data?.id?[]:[...batchIndices].map(i=>data.visible[i]?.index).filter(Number.isInteger).concat([...batchEntries]);}
function isPicked(key){return typeof key==='number'?batchIndices.has(key):batchEntries.has(key);}
function setPicked(key,on){const set=typeof key==='number'?batchIndices:batchEntries;if(on)set.add(key);else set.delete(key);}
function resetPicked(){batchScope=data?.id;batchIndices.clear();batchEntries.clear();}
function paintPicked(){

 for(const [i,t] of tiles){const on=batchHas(i);t.classList.toggle('batchSelected',on);t.setAttribute('aria-selected',String(on));}
 for(const b of $('folderEntries').children)b.setAttribute('aria-selected',String(batchEntries.has(b.dataset.path)));
 $('compareSelected').disabled=batchIndices.size<2||batchEntries.size>0;
 updateMoveSelection();
 $('batchRename').disabled=!!data?.archive||batchEntries.size>0;
 updateStatus();
}
function focusPicked(key){
 if(key==null||!isPicked(key))key=batchIndices.values().next().value??batchEntries.values().next().value;
 const i=typeof key==='number'?key:-1;choose(i,{keepPicked:true});
 entrySelection=i<0&&key?$('folderEntries').querySelector('[data-path="'+CSS.escape(key)+'"]')?.entry||null:null;
 if(entrySelection){$('filename').textContent=entrySelection.name;}
 paintPicked();
}
function pickItem(key,event={}){
 if(batchScope!==data.id)resetPicked();
 if(event.shiftKey&&batchAnchor!=null){const order=allItems(),a=order.indexOf(batchAnchor),b=order.indexOf(key);
 if(!event.ctrlKey)resetPicked();for(const k of order.slice(Math.min(a,b),Math.max(a,b)+1))setPicked(k,true);}
 else{if(!event.ctrlKey)resetPicked();setPicked(key,!event.ctrlKey||!isPicked(key));batchAnchor=key;}
 focusPicked(key);
}
function selectGroup(mode){
 if(!data||viewing)return;
 const invert=mode==='invert';if(!invert)resetPicked();
 for(const key of allItems())setPicked(key,invert?!isPicked(key):mode==='all'||typeof key==='number');
 focusPicked(selected);
}
function installMarquee(){
 const list=$('listing'),box=document.createElement('div');box.className='marquee';document.body.append(box);box.hidden=true;
 let gesture,frame;
 function point(x,y){const r=list.getBoundingClientRect();return {x:x-r.left,y:y-r.top+list.scrollTop};}
 function paint(){
  if(!gesture)return;const g=gesture,r=list.getBoundingClientRect();
  if(data?.id!==g.id||viewing){end();return;}
  const speed=g.y<r.top+16?-16:g.y>r.bottom-16?16:0;if(speed)list.scrollTop+=speed;
  const p=point(Math.max(r.left,Math.min(r.right,g.x)),Math.max(r.top,Math.min(r.bottom,g.y)));
  const x1=Math.min(g.start.x,p.x),x2=Math.max(g.start.x,p.x),y1=Math.min(g.start.y,p.y),y2=Math.max(g.start.y,p.y);
  const yTop=Math.max(r.top,r.top+y1-list.scrollTop),yBottom=Math.min(r.bottom,r.top+y2-list.scrollTop);
  Object.assign(box.style,{left:r.left+x1+'px',top:yTop+'px',width:x2-x1+'px',height:Math.max(0,yBottom-yTop)+'px'});box.hidden=false;
  batchIndices=new Set(g.images);batchEntries=new Set(g.entries);
  const intersects=(x,y,w,h)=>x<x2&&x+w>x1&&y<y2&&y+h>y1;
  const layout=gridLayout(cols,rowHeight),[first,last]=layout.range(y1,y2);
  for(let i=first;i<last;i++)if(intersects(2+layout.column(i)*colWidth,2+layout.y(i),colWidth-4,rowHeight-4))setPicked(i,!g.images.has(i));
  for(const b of $('folderEntries').children){const t=b.getBoundingClientRect();if(intersects(t.left-r.left,t.top-r.top+list.scrollTop,t.width,t.height))setPicked(b.dataset.path,!g.entries.has(b.dataset.path));}
  paintPicked();frame=speed?requestAnimationFrame(paint):null;
 }
 function end(){cancelAnimationFrame(frame);box.hidden=true;gesture=null;}
 list.addEventListener('pointerdown',e=>{
  if(e.button!==0||!data||e.target.closest('button,.tile,input,.groupHead')||e.offsetX>=list.clientWidth&&e.target===list)return;
  e.preventDefault();list.focus();batchScope=data.id;gesture={id:data.id,start:point(e.clientX,e.clientY),x:e.clientX,y:e.clientY,images:e.ctrlKey?new Set(batchIndices):new Set(),entries:e.ctrlKey?new Set(batchEntries):new Set()};list.setPointerCapture(e.pointerId);
 });
 list.addEventListener('pointermove',e=>{if(!gesture)return;gesture.x=e.clientX;gesture.y=e.clientY;cancelAnimationFrame(frame);paint();});
 list.addEventListener('pointerup',e=>{if(!gesture)return;cancelAnimationFrame(frame);gesture.x=e.clientX;gesture.y=e.clientY;paint();end();focusPicked(null);});
 list.addEventListener('lostpointercapture',()=>{if(gesture){end();focusPicked(null);}});
}
function syncFormatControls(){
  const standard=standardTypes,number=standard.filter(f=>fileTypes.has(f)).length;
  $('standardFormats').checked=number===standard.length;$('standardFormats').indeterminate=number>0&&number<standard.length;
  for(const f of knownTypes)$('type-'+f).checked=fileTypes.has(f);
  for(const opt of $('format').options)opt.disabled=Boolean(opt.value&&!fileTypes.has(opt.value));
  if($('format').selectedOptions[0]?.disabled)$('format').value='';
}
function config(){return api.viewerSettings([...fileTypes],{space:$('shellSpace').checked,middle:$('shellMiddle').checked});}
async function updateTypes(){
  syncFormatControls();put('fileTypes',[...fileTypes]);await config();if(data)await refreshFolder();
}
async function reflectMoves(result){
  if(!result?.id)return;
  const db=await selectionDB;
  await new Promise((ok,fail)=>{
    const tx=db.transaction('files','readwrite'),store=tx.objectStore('files');
    const marker=':last-rename:',previous=store.get(marker);
    previous.onsuccess=()=>{
    if(previous.result?.operation===result.id)return;
    for(const move of result.moves){
      const old=reviewKey(move.from),next=reviewKey(move.to),req=store.get(old);
      req.onsuccess=()=>{if(req.result){store.put({...req.result,originalPath:move.to,basket:!move.copy&&req.result.basket,path:next,folder:folderKey(next)});if(!move.copy)store.delete(old);}else store.delete(next);};
    }
    store.put({path:marker,operation:result.id});
    };
    tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);
  });
  await api.ackRename(result.id);
  if(saved('basketCount',0))await updateBasketCount(await allReviews());
}
async function setupOrganize(){
  const codecs=document.createElement('div');codecs.id='codecTypes';
  const hint=document.createElement('small');
  hint.textContent=loc('Requires a compatible Windows decoder. TIFF shows the first page.','次の3形式には対応するWindowsデコーダーが必要です。TIFFは先頭ページを表示します。');
  $('extraTypes').parentElement.after(hint,codecs);
  for(const f of knownTypes){
    const input=document.createElement('input');input.type='checkbox';input.id='type-'+f;
    const label=document.createElement('label');label.title=f==='raw'?rawExtensions.join(', ').toUpperCase():'';label.append(input,f==='raw'?loc('Camera RAW (embedded JPEG + Exif)','カメラRAW（埋め込みJPEG・Exif）'):f==='psp'?'PSP (JPEG preview)':formatLabel(f));
    $(standardTypes.includes(f)?'standardTypes':codecTypes.includes(f)?'codecTypes':'extraTypes').append(label);
    input.onchange=()=>{if(input.checked)fileTypes.add(f);else fileTypes.delete(f);updateTypes().catch(failure);};
  }
  $('standardFormats').onchange=()=>{for(const f of standardTypes)if($('standardFormats').checked)fileTypes.add(f);else fileTypes.delete(f);updateTypes().catch(failure);};
  for(const id of ['shellSpace','shellMiddle']){
    $(id).checked=saved(id,false);$(id).onchange=()=>{put(id,$(id).checked);config().catch(failure);};
  }
  syncFormatControls();await config();await reflectMoves(await api.resumeRename()).catch(failure);
}
let gesture=null;
function endPeek(){
  if(!gesture)return;
  clearTimeout(gesture.timer);if(gesture.open)api.endPeek().catch(failure);gesture=null;
}
function beginPeek(kind,i){
  if(gesture||viewing||!data?.visible[i])return;
  const id=data.sourceId,index=data.visible[i].index;
  gesture={kind,open:false,timer:setTimeout(()=>{
    if(data.sourceId!==id||viewing)return endPeek();
    gesture.open=true;api.peek(id,index).catch(failure);
  },180)};
}
$('listing').addEventListener('mousedown',e=>{
  const tile=e.target.closest('.tile');if(e.button!==1||!tile||e.target.closest('button'))return;
  e.preventDefault();beginPeek('middle',Number(tile.dataset.index));
});
$('listing').addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
window.addEventListener('mouseup',e=>{if(e.button===1&&gesture?.kind==='middle')endPeek();});
window.addEventListener('keydown',e=>{
  if(e.code==='Space'&&!viewing&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!e.metaKey&&!$('prefs').open&&!$('renameDialog').open&&$('listing').contains(e.target)&&!e.target.closest('button')){
    e.preventDefault();if(!e.repeat)beginPeek('space',selected);
  }
});
window.addEventListener('keyup',e=>{if(e.code==='Space'&&gesture?.kind==='space')endPeek();});
window.addEventListener('blur',endPeek);window.addEventListener('pagehide',endPeek);
let revision=0,draft=null,renaming=false,page=0;
function candidates(){
  if(!data)return [];
  if($('renameScope').value==='checked')return data.ordered.filter(r=>!/[\\/]/.test(r.name)&&reviewOf(r).checked);
  return selectedRows();
}
function renderPage(){
  const root=$('renameRows');root.replaceChildren();
  const rows=draft?.rows||[];
  for(const r of rows.slice(page*100,page*100+100)){
    const line=document.createElement('tr');line.classList.toggle('invalid',!!r.error);
    for(const s of [r.oldName,r.newName,localError(r.error)||(r.oldName===r.newName?tr('変更なし'):'')]){
      const td=document.createElement('td');td.textContent=s;line.append(td);
    }root.append(line);
  }
  $('renameTable').scrollTop=0;
  $('renamePager').hidden=rows.length<=100;
  $('renamePrev').disabled=page===0;$('renameNext').disabled=(page+1)*100>=rows.length;
  $('renamePage').textContent=(page+1)+' / '+Math.ceil(rows.length/100);
}
const pager=document.createElement('div');pager.id='renamePager';pager.hidden=true;
const prevPage=button(tr('前の100件'),()=>{page--;renderPage();}),nextPage=button(tr('次の100件'),()=>{page++;renderPage();}),pageNum=document.createElement('span');
prevPage.id='renamePrev';nextPage.id='renameNext';pageNum.id='renamePage';pager.append(prevPage,pageNum,nextPage);$('renameTable').after(pager);
async function previewRename(){
  const seq=++revision;draft=null;page=0;renderPage();$('renameApply').disabled=true;
  const template=$('renameMode').value==='template';$('templateFields').hidden=!template;$('replaceFields').hidden=template;
  const rows=candidates();if(!rows.length){$('renameStatus').textContent=tr('対象画像がありません');return;}
  try{
    const pattern=$('renameTemplate').value;
    const fields=template?await renameFields(rows,pattern,seq):undefined;
    if(seq!==revision||!$('renameDialog').open)return;
    const result=await api.previewRename(data.sourceId,rows.map(r=>r.index),{mode:$('renameMode').value,template:pattern,fields,start:$('renameStart').value,find:$('renameFind').value,replace:$('renameReplace').value});
    if(seq!==revision)return;
    draft=result;renderPage();
    const errors=result.rows.filter(r=>r.error).length,changes=result.rows.filter(r=>r.oldName!==r.newName).length;
    $('renameStatus').textContent=rows.length+tr(' 枚のうち ')+changes+tr(' 枚を変更')+(errors?tr(' ／ 要確認 ')+errors+tr(' 枚'):'');
    $('renameApply').disabled=!changes||!!errors;
  }catch(e){if(seq===revision)$('renameStatus').textContent=workError(e);}
}
async function openRename(){
  if(!data||job)return msg(tr('処理の完了を待ってください'));
  endPeek();
  try{const pending=await api.resumeRename();if(pending){await reflectMoves(pending);await refreshFolder();}}
  catch(e){failure(e);return;}
  if(!$('renameDialog').open)$('renameDialog').showModal();void previewRename();
}
$('batchRename').onclick=openRename;$('renameCancel').onclick=()=>{if(!renaming)$('renameDialog').close();};
$('renameDialog').addEventListener('cancel',e=>{if(renaming)e.preventDefault();});
let renameTimer;
$('renameDialog').addEventListener('input',()=>{
  if(renaming)return;
  clearTimeout(renameTimer);revision++;draft=null;$('renameApply').disabled=true;
  renameTimer=setTimeout(()=>{if($('renameDialog').open)void previewRename()},170);
});
$('renameDialog').addEventListener('close',()=>{clearTimeout(renameTimer);revision++});
$('renameApply').onclick=async()=>{
  if(!draft||renaming)return;
  renaming=true;
  const fields=Array.from($('renameDialog').querySelectorAll('button,input,select'));for(const f of fields)f.disabled=true;
  try{
    const result=await api.applyRename(draft.token);
    await reflectMoves(result);batchIndices.clear();$('renameDialog').close();
    await refreshFolder();msg(result.moves.length+tr(' 枚の名前を変更しました')+(result.error?tr(' ／ 中断：')+result.error:''));
  }catch(e){$('renameStatus').textContent=e.message;draft=null;}
  finally{renaming=false;for(const f of fields)f.disabled=false;$('renameApply').disabled=true;}
};
