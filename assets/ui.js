'use strict';
const $=id=>document.getElementById(id), api=window.desktop;
function saved(key,fallback) {
  try {return JSON.parse(localStorage.getItem(key))??fallback;} catch {return fallback;}
}
function put(key,value){localStorage.setItem(key,JSON.stringify(value));}
function button(label,action,title=label) {
  const b=document.createElement('button');b.textContent=label;b.title=title;b.onclick=action;return b;
}
const comparePath=(a,b)=>a?.toLowerCase()===b?.toLowerCase();
const workers=[new Worker('thumb.js'),new Worker('thumb.js')].map(worker=>({worker,busy:false}));
const tiles=new Map(), thumbs=new Map(), stats=new Map(), requests=new Set();
let imported=[], extras=saved('favorites',[]), tabs=saved('tabs',[]), sideTab=saved('treeFirst',true)?'tree':'fav',sideVersion=0;
let home='', data=null,selected=-1,history=[],cursor=-1,opening=0;
let openingFolder=false;
let cols=1,colWidth=150,rowHeight=164,drawScheduled=false,focusBeforeView=null,viewing=false,full=false;
let metadataWorker=null,metaTimer,selectionVersion=0,largeVersion=0,metaCache=new Map(),bboxCopies=[];
let scale=Math.min(280,Math.max(80,Number(saved('thumbnailSize',150))||150));
let propVisible=saved('properties',true);
const expanded=new Set(), childrenCache=new Map();
let roots=null;
const msg=text=>showNotice(text);
function failure(err){msg(localError(String(err.message||err).replace(/^.*?Error: /,'')));}
function imgURL(i){return '/image/'+data.sourceId+'/'+data.visible[i].index;}
function showProperties(){
  $('properties').hidden=!propVisible;
  $('props').setAttribute('aria-pressed',String(propVisible));
  scheduleHistogram();
}
function snapshot(){
  const index=selected;
  return {time:Date.now(),dir:data?.dir,index,name:data?.files[index],entryPath:entrySelection?.path,top:viewing?focusBeforeView.top:$('listing').scrollTop,criteria:criteria()};
}
async function openPath(path,{at=null,restore=null,refresh=false}={}){
  if(!path)return;
  const gen=++opening;
  openingFolder=true;
  msg(tr('フォルダーを読み込み中…'));
  try{
    if(folderRefresh)await folderRefresh;
    if(gen!==opening)return;
    const old=data?snapshot():null;
    const targetCriteria=restore?.criteria || (old && comparePath(old.dir,path)?old.criteria:null);
    const recursive=targetCriteria?.recursive??$('recursive').checked;
    const next=await api.open(path,recursive,refresh);
    if(!next || gen!==opening)return;
    next.reviews=await readSelections(next.dir,recursive);if(gen!==opening)return;
    if(old && cursor>=0)history[cursor]={...old,time:history[cursor]?.time||old.time};
    if(at!==null)cursor=at;
    else if(!old || !comparePath(old.dir,next.dir)) {history.splice(cursor+1);history.push({dir:next.dir,time:Date.now()});cursor=history.length-1;}
    else if(!next.focus && !restore)restore=old;
    if(full)void api.fullscreen(false);
    stopSlides();viewing=false;drawFilmstrip();focusBeforeView=null;setModeChrome();clearLarge();
    const search=old?$('search').value:(targetCriteria?.search||'');
    prepareCatalog(next,targetCriteria,next.focus&&!search.toLowerCase().trim().split(/\s+/).every(w=>next.focus.toLowerCase().includes(w))?'':search);restoreThumbSize(next.dir);selected=-1;metaCache.clear();stats.clear();clearThumbs();
    $('space').replaceChildren();tiles.clear();$('address').value=next.dir;
    historyDesk.nextFolder();historyDesk.syncNav();put('lastDir',next.dir);
    $('back').disabled=cursor<=0;$('forward').disabled=cursor>=history.length-1;$('up').disabled=comparePath(next.parent,next.dir);
    $('view').disabled=!data.files.length;
    $('empty').textContent=data.files.length||$('folderEntries').childElementCount?'':tr('このフォルダーに表示できる画像はありません');
    draw();$('listing').scrollTop=restore?.top||0;draw();
    const byName=data.files.indexOf(next.focus||restore?.name);
    const idx=byName>=0?byName:Math.min(restore?.index??0,data.files.length-1);
    const entryPath=restore?.entryPath||(!restore?old?.dir:null);
    const entries=$('folderEntries').children;
    const previous=!next.focus&&entryPath&&[...entries].find(b=>comparePath(b.dataset.path,entryPath));
    if(previous){
      previous.click();previous.scrollIntoView({block:'nearest'});
    }else if(!next.focus&&!restore&&entries.length)choose(-1);
    else choose(idx,{reveal:!!next.focus || Boolean(restore?.name && byName!==restore.index)});
    updateStatus();void renderSide(true);
    if(next.focus||restore?.name)reveal(selected);$('listing').focus({preventScroll:true});
  }catch(e){if(gen===opening){if(data)$('address').value=data.dir;failure(e);}}
  finally{
    if(gen===opening){
      openingFolder=false;
      if($('notice').textContent===tr('フォルダーを読み込み中…'))msg('');
    }
  }
}
function historyMove(delta){
  const i=cursor+delta;
  if(history[i])void openPath(history[i].dir,{at:i,restore:history[i]});
}
function clearThumbs(){
  for(const v of thumbs.values())if(v.src)URL.revokeObjectURL(v.src);
  thumbs.clear();
}
function info(i){
  const id=data.id;
  if(!stats.has(i)){
    const result=Promise.resolve(rowStat(data.visible[i])).catch(e=>{if(data?.id===id)stats.delete(i);throw e;});
    stats.set(i,result);
  }
  return stats.get(i);
}
function scheduleDraw(){
  if(!drawScheduled){drawScheduled=true;requestAnimationFrame(()=>{drawScheduled=false;draw();});}
}
function draw(){
  if(!data||viewing)return;
  const list=$('listing'), space=$('space');
  cols=Math.max(1,Math.floor((list.clientWidth-4)/(scale+6)));
  $('sizeValue').textContent=cols+tr('列');
  colWidth=(list.clientWidth-4)/cols;rowHeight=scale+29;
  list.style.setProperty('--entry-columns',cols);list.style.setProperty('--entry-height',rowHeight+'px');
  const layout=gridLayout(cols,rowHeight);
  space.style.height=layout.height+'px';
  if(!layout.entriesPlaced){
    const items=$('folderEntries').children;
    for(let n=folderCount;n<items.length;n++){
      const slot=layout.tailTop===undefined?n+data.files.length:n-folderCount;
      items[n].style.gridColumn=String(slot%cols+1);
      items[n].style.gridRow=String(Math.floor(slot/cols)+1);
      if(layout.tailTop!==undefined)items[n].style.transform='translateY('+layout.tailTop+'px)';
    }
    layout.entriesPlaced=true;
  }
  const row=Math.floor(list.scrollTop/rowHeight);
  const imageTop=list.scrollTop;
  const [first,last]=layout.range(imageTop-rowHeight,imageTop+list.clientHeight+rowHeight);
  drawHeaders(layout,list);
  for(const [i,node] of tiles)if(i<first||i>=last){node.remove();tiles.delete(i);}
  for(let i=first;i<last;i++){
    let node=tiles.get(i);
    if(!node){
      node=document.createElement('div');node.className='tile';node.draggable=!data.archive;node.dataset.index=i;node.id='tile-'+i;node.setAttribute('role','option');node.title=data.files[i];
      const ph=document.createElement('span');ph.className='placeholder';
      const caption=document.createElement('span');caption.className='caption';caption.textContent=data.files[i];node.append(ph,reviewControls(),caption);paintReview(node,reviewOf(data.visible[i]));
      tiles.set(i,node);space.append(node);
    }
    node.style.left=(2+layout.column(i)*colWidth)+'px';node.style.top=(2+layout.y(i))+'px';
    node.style.width=Math.max(1,colWidth-4)+'px';node.style.height=(rowHeight-4)+'px';
    node.setAttribute('aria-selected',String(batchHas(i)));node.classList.toggle('batchSelected',batchHas(i));paintThumb(i);
  }
  pump();
}
function paintThumb(i){
  const v=thumbs.get(i),node=tiles.get(i);
  if(!v||!node)return;
  if(v.error){node.firstChild.textContent=tr('プレビューなし');return;}
  if(node.firstChild.tagName!=='IMG'){
    const img=document.createElement('img');img.alt='';img.draggable=false;img.src=v.src;node.firstChild.replaceWith(img);
  }
}
let imageMissId=null,scrollHelper=null,releaseHelperTimer;
function releaseScrollHelper(){
  if(scrollHelper&&!scrollHelper.busy){
    scrollHelper.worker.terminate();
    workers.splice(workers.indexOf(scrollHelper),1);
    scrollHelper=null;
  }
}
function pump(loan){
  if(!data||(viewing&&!filmIndices().length)||maintenancePaused||$('prefs').open)return;
  const visible=Array.from(tiles.keys()).sort((a,b)=>a-b);
  const list=$('listing');
  const coldScroll=!viewing&&list.scrollTop>0&&imageMissId===data.id;
  let order,inView;
  if(coldScroll||loan){
    const [start,end]=gridLayout(cols,rowHeight).range(list.scrollTop,list.scrollTop+list.clientHeight);
    inView=i=>i>=start&&i<end;
    order=visible.filter(inView);
    if(!loan)order.push(...visible.filter(i=>i>=end),...visible.filter(i=>i<start));
  }else{
    const first=Math.floor(list.scrollTop/rowHeight)*cols;
    order=viewing?filmIndices():[...visible.filter(i=>i>=first),...visible.filter(i=>i<first)];
  }
  const needed=i=>!thumbs.has(i)&&!requests.has(data.id+':'+i);
  if(!loan&&coldScroll&&
     !scrollHelper&&workers.every(slot=>slot.busy)&&order.some(i=>inView(i)&&needed(i))){
    scrollHelper={worker:new Worker('thumb.js'),busy:false};
    workers.push(scrollHelper);
  }
  for(const slot of loan?[loan]:workers){
    if(slot.busy)continue;
    const index=slot===scrollHelper?order.find(i=>coldScroll&&inView(i)&&needed(i)):order.find(needed);
    if(index===undefined)break;
    const id=data.id,token=id+':'+index,url=imgURL(index);
    slot.busy=true;requests.add(token);
    if(slot===scrollHelper)clearTimeout(releaseHelperTimer);
    const finish=result=>{
      if(data?.id===id && result){
        if(result.hit===false)imageMissId=id;
        thumbs.set(index,result.error?{error:true}:{src:URL.createObjectURL(result.blob),width:result.width,height:result.height,hit:result.hit});
        paintThumb(index);paintFilmThumb(index);
        if(index===selected)showDimensions();
        if(thumbs.size>240)for(const [key,v] of thumbs){
          if(!tiles.has(key) && !filmIndices().includes(key) && key!==selected){if(v.src)URL.revokeObjectURL(v.src);thumbs.delete(key);}
          if(thumbs.size<=180)break;
        }
      }
      requests.delete(token);slot.busy=false;
      if(slot===scrollHelper)releaseHelperTimer=setTimeout(releaseScrollHelper,250);
      loan?.done();pump();
    };
    slot.worker.onmessage=e=>finish(e.data);
    slot.worker.onerror=()=>finish({error:true});
    info(index).then(s=>{
      if(data?.id!==id || (viewing?!filmIndices().includes(index):!tiles.has(index))){finish(null);return;}
      slot.worker.postMessage({url,key:s.key});
    }).catch(()=>finish({error:true}));
  }
}
function reveal(i){
  if(i<0)return;
  const list=$('listing'),y=gridLayout(cols,rowHeight).y(i);
  if(y<list.scrollTop)list.scrollTop=y;
  else if(y+rowHeight>list.scrollTop+list.clientHeight)list.scrollTop=y+rowHeight-list.clientHeight;
  draw();
}
function showDimensions(){
  const t=thumbs.get(selected),v=$('dim');
  if(v && t?.width){v.textContent=t.width+' × '+t.height;updateStatus();}
}
function fact(name,value,id=''){
  const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value;if(id)dd.id=id;$('facts').append(dt,dd);
}
function seedFromSettings(settings){
  // Match the main Seed field only. Keep the original digits, including zero.
  return settings?.match(/(?:^|[,\r\n])\s*Seed\s*:\s*([+-]?\d+)(?=\s*(?:[,\r\n]|$))/i)?.[1]||'';
}
function generationText(positive,negative,settings){
  return [positive,negative?.trim()?'Negative prompt: '+negative:'',settings].filter(s=>s?.trim()).join('\n');
}
function copyGeneration(positive,negative,settings){
  const text=generationText(positive,negative,settings);
  if(text)return copyText(text,'all');
}
let positiveCopy='',seedCopy='',bboxPrompt='',promptMetaLoading=false,pendingPromptMenu=null;
let currentDepth=null;
function renderMeta(m={}){
  // Status follows the current selection even when retaining metadata is disabled.
  currentDepth=m.depth??null;
  promptMetaLoading=Boolean(m.loading);
  const openViewer=$('generationOpen');
  openViewer.textContent=loc('Prompt Viewer','プロンプトビューアー');
  openViewer.disabled=!m.summary;
  openViewer.onclick=m.summary?()=>openGenerationPanel(m,data.files[selected]):null;
  renderDetails(m);displayResources(m.resources||[]);
  updateStatus();
  const kind=m.provenance?.kind||'';
  $('modelSource').textContent=kind.includes('workflow')?tr('保存ワークフローから復元'):kind==='saved-parameters'?tr('画像に保存された生成設定'):kind?tr('画像に保存された実行時入力'):'';
  bboxPrompt=m.bbox?.length?BBoxView.promptText(m.bbox):'';
  const savedPrompt=mainPrompt(m);
  generationTools.propertyParams(m.settings||'');
  positiveCopy=savedPrompt;
  seedCopy=seedFromSettings(m.settings);
  $('quickGeneration').disabled=promptMetaLoading||![savedPrompt,m.negative,m.settings].some(s=>s?.trim());
  $('quickPrompt').disabled=!positiveCopy;
  $('quickSeed').disabled=!seedCopy;
  $('quickSeed').title=seedCopy?'Seed: '+seedCopy:loc('No seed found','シードがありません');
  $('copyBBoxPrompt').disabled=!bboxPrompt;
  const text=m.rawPreview===false?loc('No embedded JPEG preview','埋め込みJPEGプレビューがありません'):m.error || savedPrompt || (m.loading?tr('読み込み中…'):selected<0?tr('画像を選択してください'):tr('保存されたプロンプトはありません'));
  $('positive').textContent=text;
  $('positiveHeading').hidden=!positiveCopy;
  $('copy').disabled=!positiveCopy;
  $('copyNeg').disabled=!m.negative;
  for(const [section,id,value] of [['negPart','negative',m.negative],['settingsPart','settings',m.settings],['notesPart','notes',[m.provenance?.kind?.includes('reconstructed')?tr('ワークフローから再構成した情報です。'):'',...(m.warnings||[])].filter(Boolean).join('\n')]]){
    $(section).hidden=!value;$(id).textContent=value||'';
  }
  $('bboxPart').hidden=!m.bbox?.length;$('bbox').replaceChildren();bboxCopies=[];
  if(m.bbox?.length){
    const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const result=BBoxView.render(m.bbox,language,escape);
    $('bboxTitle').textContent=result.title;$('bbox').innerHTML=result.html;bboxCopies=result.copies;
    $('bboxPart').open=true;
  }
  if(pendingPromptMenu&&(pendingPromptMenu.version!==selectionVersion||!promptMetaLoading)){
    const pending=pendingPromptMenu;
    pendingPromptMenu=null;
    if(pending.version===selectionVersion)runPromptMenuAction(pending.id);
  }
}
let metaBusy=false,metaIdleTimer;
let colorTimer;
const colorMemo=new Map();
function showColor(row,version){
  const key=rowStat(row).key;
  fact(tr('ICC プロファイル'),tr(colorMemo.get(key)||'…'),'icc');
  if(colorMemo.has(key))return;
  const id=data.sourceId;
  colorTimer=setTimeout(async()=>{
    let name;try{name=await api.color(id,row.index);}catch{name=tr('判定できませんでした');}
    if(version!==selectionVersion)return;
    if(colorMemo.size>=64)colorMemo.delete(colorMemo.keys().next().value);
    colorMemo.set(key,name);$('icc').textContent=tr(name);
  },100);
}
function choose(index,{reveal:scroll=false,keepPicked=false,viewStep=0}={}){
  if(!data)return;
  if(index>=0)clearEntrySelection();
  if(index<0 || index>=data.files.length)index=-1;
  if(!viewing&&!keepPicked){resetPicked();batchAnchor=index<0?null:index;if(index>=0)batchIndices.add(index);}
  const previous=selected;selected=index;paintInspector();
  updateMoveSelection();
  $('compareSelected').disabled=batchScope!==data.id||batchIndices.size<2||batchEntries.size>0;
  tiles.get(previous)?.setAttribute('aria-selected','false');
  tiles.get(index)?.setAttribute('aria-selected','true');
  if(index>=0)$('listing').setAttribute('aria-activedescendant','tile-'+index);
  else $('listing').removeAttribute('aria-activedescendant');
  if(scroll && !viewing)reveal(index);if(!viewing)paintPicked();
  clearTimeout(colorTimer);clearTimeout(metaTimer);
  if(metaBusy){metadataWorker?.terminate();metadataWorker=null;metaBusy=false;}
  const v=++selectionVersion;
  scheduleHistogram();
  $('filename').textContent=data.files[index]||'';$('facts').replaceChildren();
  const cachedMeta=metaCache.get(index);
  if(!cachedMeta)renderMeta({loading:index>=0});
  showBrowsePreview();
  if(index<0){clearLarge();paintPicked();updateStatus();return;}
  fact(tr('画像サイズ'),'…','dim');showDimensions();showColor(data.visible[index],v);$('properties').scrollTop=0;
  info(index).then(s=>{
    if(v!==selectionVersion)return;
    fact(tr('容量'),new Intl.NumberFormat(language,{maximumFractionDigits:1}).format(s.bytes/1024)+' KB');
    fact(tr('作成'),new Date(s.created).toLocaleString(language));fact(loc('Modified','更新日時'),new Date(s.modified).toLocaleString(language));
  }).catch(()=>{});
  if(/\.psp(image)?$/i.test(data.files[index]))renderMeta({error:tr('PSP 埋め込みJPEGプレビュー')});
  else if(/\.psd$/i.test(data.files[index]))renderMeta({error:tr('PSD は画像プレビューのみ対応しています')});
  else if(cachedMeta)renderMeta(cachedMeta);
  else metaTimer=setTimeout(()=>{
    clearTimeout(metaIdleTimer);
    const worker=metadataWorker??new Worker('metadata.js');metadataWorker=worker;metaBusy=true;
    const done=m=>{
      if(metadataWorker!==worker||v!==selectionVersion)return;
      metaBusy=false;worker.onmessage=null;worker.onerror=null;
      if(!m.error){
        // Reuse the loaded parser for a short burst of selections in either mode.
        metaIdleTimer=setTimeout(()=>{worker.terminate();if(metadataWorker===worker)metadataWorker=null;},1500);
        generationTools.cacheViewer(index,m);
      }else{worker.terminate();metadataWorker=null;}
      renderMeta(m);
    };
    worker.onmessage=e=>done(e.data);worker.onerror=()=>done({error:tr('生成情報を読み込めませんでした')});
    worker.postMessage({url:imgURL(index),name:data.files[index],raw:data.visible[index].ext==='raw'});
  },viewing?8:35);
  if(viewing){loadLarge(viewStep);drawFilmstrip();}
  updateStatus();
}
function setModeChrome(){
  document.body.classList.toggle('viewing',viewing);
  $('listing').hidden=viewing;$('stage').hidden=!viewing;
  $('manage').setAttribute('aria-pressed',String(!viewing));$('view').setAttribute('aria-pressed',String(viewing));
  $('size').disabled=viewing;updateSizeButtons();
}
function enterView(){
  if(folderRefresh){void folderRefresh.then(enterView);return;}
  if(viewing||selected<0)return;
  focusBeforeView={index:selected,top:$('listing').scrollTop};
  viewing=true;setModeChrome();scheduleHistogram();loadLarge();drawFilmstrip();showBrowsePreview();$('stage').focus();
  if(options.openViewFullscreen)setFullscreen(true);
}
function exitView(){
  if(!viewing)return;
  if(full){setFullscreen(false);}
  const restore=focusBeforeView;
  stopSlides();viewing=false;drawFilmstrip();setModeChrome();clearLarge();draw();
  $('listing').scrollTop=restore.top;draw();choose(selected,{reveal:true});$('listing').focus({preventScroll:true});
}
function reflectFullscreen(value){full=value;cursorMovement();document.body.classList.toggle('full',value);scheduleHistogram();$('full').textContent=value?tr('全画面を解除'):tr('全画面');}
function setFullscreen(value){if(!viewing)return;reflectFullscreen(value);void api.fullscreen(value).catch(failure);}
function step(n){
  if(selected<0)return;
  const i=viewing&&options.wrapImages?wrapImageIndex(selected+n):Math.max(0,Math.min(data.files.length-1,selected+n));
  if(i!==selected)choose(i,{reveal:true,viewStep:Math.sign(n)});
}
function addRow(parent,item,tree=false,depth=0,gen=sideVersion){
  const row=document.createElement('div');row.className='sideRow';row.style.paddingLeft=Math.min(60,depth*12)+'px';
  const children=document.createElement('div');
  if(tree){
    const exp=button(expanded.has(item.path.toLowerCase())?'▾':'▸',()=>{
      if(expanded.has(item.path.toLowerCase()))expanded.delete(item.path.toLowerCase());else expanded.add(item.path.toLowerCase());
      void renderSide();
    },item.name+tr(' のサブフォルダー'));exp.className='expander';exp.setAttribute('aria-expanded',String(expanded.has(item.path.toLowerCase())));row.append(exp);
  }
  const link=button('',async()=>{if(await api.isDir(item.path)||(fileTypes.has('raw')&&rawPattern.test(item.path))||/\.(webp|avif|gif|pspimage|psp|psd|jpe?g|jpe|jfif|a?png|bmp|tiff?|ico|tga|heic|heif|jxl|jp2|j2k|jpf|zip|rar)$/i.test(item.path)){await openPath(item.path);if(comparePath(data?.dir,item.path))$('sidebody').querySelector('.sideLink[data-path="'+CSS.escape(item.path)+'"]')?.focus({preventScroll:true});}else await api.showFile(item.path);},item.path);link.className='sideLink';link.dataset.path=item.path;
  link.oncontextmenu=e=>{e.preventDefault();link.focus();void sidebarMenu(item.path,e).catch(failure);};link.classList.toggle('active',comparePath(data?.dir,item.path));
  const icon=document.createElement('span');icon.className='folderIcon';icon.textContent='▰';link.append(icon,document.createTextNode(item.name));row.append(link);parent.append(row);
  if(!tree){
    row.dataset.orderId=reviewKey(item.path);
    link.setAttribute('aria-label',item.name);
    link.classList.add('reorderHandle');link.title=item.path+'\n'+loc('Drag to reorder · Right-click to edit','ドラッグで並べ替え · 右クリックで編集');
  }
  if(tree && sideTab==='tree' && link.classList.contains('active'))requestAnimationFrame(()=>{if(gen===sideVersion)link.scrollIntoView({block:'nearest'});});
  if(tree && expanded.has(item.path.toLowerCase())){
    parent.append(children);
    const key=item.path.toLowerCase();
    if(!childrenCache.has(key))childrenCache.set(key,api.children(item.path).then(sortSideItems).catch(e=>{childrenCache.delete(key);throw e;}));
    childrenCache.get(key).then(items=>{
      if(gen===sideVersion)for(const child of items)addRow(children,child,true,depth+1,gen);
    }).catch(()=>{if(gen===sideVersion)children.textContent=tr('フォルダーを開けません');});
  }
}
function sortSideItems(items){
  return items.sort((a,b)=>collator.compare(a.name,b.name));
}
function sortByOrder(items,key,id){
  const rank=new Map(saved(key,[]).map((value,index)=>[value,index]));
  return items.sort((a,b)=>(rank.get(id(a))??Infinity)-(rank.get(id(b))??Infinity));
}
function visibleFavorites(){
  const hidden=new Set(saved('hiddenFavorites',[])),names=saved('favoriteNames',{}),items=new Map();
  for(const f of [...imported,...extras]){
    const key=reviewKey(f.path);
    if(!hidden.has(key)&&!items.has(key))items.set(key,{...f,name:names[key]||f.name});
  }
  return sortByOrder([...items.values()],'favoriteOrder',f=>reviewKey(f.path));
}
async function renderSide(revealCurrent=false){
  if(revealCurrent && sideTab==='tree')for(const p of data?.ancestors||[])expanded.add(p.toLowerCase());
  const gen=++sideVersion,bar=$('tabs'),body=$('sidebody'),top=body.scrollTop;
  bar.replaceChildren();body.replaceChildren();
  const choices=[{id:'fav',name:tr('お気に入り')},{id:'tree',name:tr('ツリー')},...tabs];
  if(saved('treeFirst',true))[choices[0],choices[1]]=[choices[1],choices[0]];
  sortByOrder(choices,'tabOrder',t=>t.id);
  for(const tab of choices){
    const b=button(tab.name,()=>{sideTab=tab.id;void renderSide(true);},(tab.path||tab.name)+'\n'+loc('Drag to reorder','ドラッグで並べ替え'));
    b.dataset.orderId=tab.id;b.classList.add('reorderHandle');b.setAttribute('role','tab');b.setAttribute('aria-label',tab.name);b.setAttribute('aria-selected',String(sideTab===tab.id));bar.append(b);
  }
  bar.append(button('＋',async()=>{
    if(!data)return;const p=data.dir;
    const old=tabs.find(t=>comparePath(t.path,p));
    if(old){sideTab=old.id;}else{const t={id:crypto.randomUUID(),name:p.split(/[\\/]/).filter(Boolean).pop()||p,path:p};tabs.push(t);put('tabs',tabs);sideTab=t.id;expanded.add(p.toLowerCase());}
    void renderSide();
  },tr('現在のフォルダーをタブに追加')));
  if(sideTab==='fav'){
    for(const item of visibleFavorites())addRow(body,item);
    if(!body.childElementCount)body.textContent=tr('フォルダーをここにドロップして登録');
  }else if(sideTab==='tree'){
    try{
      const root=data?.ancestors?.[0];
      if(root)addRow(body,{name:root,path:root},true);
      roots??=await api.treeRoots();if(gen===sideVersion)for(const item of roots)if(!comparePath(item.path,root))addRow(body,item,true);
    }
    catch(e){if(gen===sideVersion)failure(e);}
  }else{
    const tab=tabs.find(t=>t.id===sideTab);
    if(tab){
      bar.append(button('×',()=>{tabs=tabs.filter(t=>t!==tab);put('tabs',tabs);sideTab='fav';void renderSide();},tr('このタブを閉じる')));
      addRow(body,tab,true);
    }
  }
  if(gen===sideVersion && !(sideTab==='tree' && revealCurrent))body.scrollTop=top;
}
window.addEventListener('storage',({key})=>{
  if(key==='favorites')extras=saved('favorites',[]);
  if(key==='tabs'){
    tabs=saved('tabs',[]);
    if(!['tree','fav'].includes(sideTab)&&!tabs.some(t=>t.id===sideTab))sideTab='fav';
  }
  if(key==='favoriteThumbSizes')Object.assign(favoriteSizes,saved(key,{}));
  if(key==='treeFirst')$('treeFirst').checked=saved(key,true);
  if(['favorites','favoriteOrder','hiddenFavorites','favoriteNames','tabs','tabOrder','treeFirst'].includes(key))void renderSide();
  if(key==='shellSpace'||key==='shellMiddle'){
    $(key).checked=saved(key,false);
    config().catch(failure);
  }
});
const favoriteSizes=saved('favoriteThumbSizes',{});
function sizeFavorite(dir){
  const key=reviewKey(dir||'').replace(/\\$/,'');
  return [...imported,...extras].map(f=>reviewKey(f.path).replace(/\\$/,'')).filter(p=>p && (key===p||key.startsWith(p+'\\'))).sort((a,b)=>b.length-a.length)[0];
}
function updateSizeButtons(){$('smaller').disabled=viewing||scale<=80;$('larger').disabled=viewing||scale>=280;}
function restoreThumbSize(dir){
  const pref=favoriteSizes[sizeFavorite(dir)]??saved('thumbnailSize',150);
  scale=Math.max(80,Math.min(280,Number(pref)||150));$('size').value=scale;updateSizeButtons();
}
function resizeThumb(newSize){
  const anchor=Math.floor($('listing').scrollTop/rowHeight)*cols;
  scale=Math.max(80,Math.min(280,Number(newSize)));$('size').value=scale;const favorite=sizeFavorite(data?.dir);if(favorite){favoriteSizes[favorite]=scale;put('favoriteThumbSizes',{...saved('favoriteThumbSizes',{}),[favorite]:scale});}else if(data)put('thumbnailSize',scale);updateSizeButtons();
  if(data&&!viewing){draw();if(selected>=0)reveal(selected);else if(data.files.length)$('listing').scrollTop=gridLayout(cols,rowHeight).y(Math.min(anchor,data.files.length-1));draw();}
}
$('listing').addEventListener('scroll',scheduleDraw);
new ResizeObserver(()=>{if(data&&!viewing&&$('listing').clientWidth){draw();if(!entrySelection)reveal(selected);}}).observe($('listing'));
$('listing').onclick=e=>{if(e.target.closest('[data-field]')){reviewAction(e);return;}const t=e.target.closest('.tile');if(t){pickItem(Number(t.dataset.index),e);$('listing').focus();}};
$('listing').ondblclick=e=>{if(e.target.closest('.tile')&&!e.target.closest('button'))enterView();};
$('stage').ondblclick=e=>{if(!e.target.closest('button')){cancelZoomClick();exitView();}};
$('stage').onmousedown=e=>{if(e.button===1){e.preventDefault();setFullscreen(!full);}};
$('stage').onauxclick=e=>{if(e.button===1)e.preventDefault();};
$('manage').onclick=exitView;$('return').onclick=exitView;$('view').onclick=enterView;
$('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1);$('full').onclick=()=>setFullscreen(!full);
for(const type of ['mousedown','mouseup','auxclick']){
  window.addEventListener(type,e=>{
    if((e.button!==3&&e.button!==4)||document.querySelector('dialog[open]'))return;
    e.preventDefault();
    if(type==='mouseup')$(e.button===3?'back':'forward').click();
  });
}
$('home').onclick=()=>openPath(home);$('back').onclick=()=>historyMove(-1);$('forward').onclick=()=>historyMove(1);
$('up').onclick=()=>data&&openPath(data.parent);$('pick').onclick=async()=>openPath(await api.pick());
$('addressForm').onsubmit=e=>{e.preventDefault();void openPath($('address').value.trim());};
$('props').onclick=()=>{propVisible=!propVisible;put('properties',propVisible);showProperties();scheduleDraw();};
function currentOrigin(kind){
  const source=historyDesk.origin();
  if(source&&kind==='positive'&&seedCopy)source.seed=seedCopy;
  return source;
}
async function copyText(value,kind,origin=kind?currentOrigin(kind):null){
  const source=document.activeElement;
  try{
    await api.copyText(value);
    const notice=kind&&historyDesk.record(kind,value,origin);
    msg(notice||tr('コピーしました'));
    if(source?.matches('dialog[open] button')){
      source.classList.add('genCopied');
      setTimeout(()=>source.classList.remove('genCopied'),900);
    }
    return true;
  }
  catch(e){failure(e);}
}
function setPromptCopyIcon(button,run,label){
  if(label){button.title=label;button.setAttribute('aria-label',label);}
  button.append($('promptCopyGlyph').content.cloneNode(true));
  button.onclick=run;
  return button;
}
function runPromptMenuAction(id){
  if(promptMetaLoading){pendingPromptMenu={id,version:selectionVersion};return;}
  if(id==='copyGeneration'&&!$('quickGeneration').disabled)return copyGeneration(positiveCopy,$('negative').textContent,$('settings').textContent);
  if(id==='partialPrompt'&&(positiveCopy||$('negative').textContent))return generationTools.partial(positiveCopy,$('negative').textContent);
  if(id==='copyPrompt'&&positiveCopy)return copyText(positiveCopy,'positive');
  if(id==='copySeed'){
    if(seedCopy)return copyText(seedCopy,'Seed');
    return msg(loc('No seed found','シードがありません'));
  }
  if(id==='promptView'&&!$('generationOpen').disabled)return $('generationOpen').click();
  msg(loc('No saved prompt information','保存されたプロンプト情報はありません'));
}
$('quickGeneration').onclick=()=>runPromptMenuAction('copyGeneration');
$('quickPrompt').onclick=()=>copyText(positiveCopy,'positive');
$('quickSeed').onclick=()=>copyText(seedCopy,'Seed');
setPromptCopyIcon($('copy'),()=>copyText(positiveCopy,'positive'));
setPromptCopyIcon($('copyNeg'),()=>copyText($('negative').textContent,'negative'));
$('copyBBoxPrompt').onclick=()=>copyText(bboxPrompt,'BBox');
$('copyBBoxData').onclick=()=>copyText(bboxCopies[0]||'','BBox');
$('bbox').onclick=e=>{const b=e.target.closest('[data-bbox-copy]');if(b)void copyText(bboxCopies[Number(b.dataset.bboxCopy)]||'','BBox');};
$('smaller').onclick=()=>resizeThumb(scale-10);$('larger').onclick=()=>resizeThumb(scale+10);
$('size').oninput=e=>resizeThumb(e.target.value);
$('listing').addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();resizeThumb(scale+(e.deltaY<0?10:-10));}},{passive:false});
window.addEventListener('keydown',e=>{
  if(e.defaultPrevented||document.querySelector('dialog[open]')||e.isComposing)return;
  if(e.altKey&&!e.ctrlKey&&!e.shiftKey){
    const id={ArrowLeft:'back',ArrowRight:'forward',ArrowUp:'up',Home:'home'}[e.key];
    if(id){e.preventDefault();$(id).click();return;}
  }
  if(e.target.closest('input,select,textarea,[contenteditable=true]'))return;
  if(!viewing&&e.key==='Backspace'&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){
    e.preventDefault();$('up').click();return;
  }
  if(e.key==='Escape' && viewing){if(full)setFullscreen(false);else exitView();}
  else if((e.key==='F11'||e.key.toLowerCase()==='f') && viewing){e.preventDefault();setFullscreen(!full);}
  else if(e.target.closest('button,summary,#sidebar,#properties'))return;
  else if(e.key==='Enter'){e.preventDefault();if(!e.repeat){if(viewing)exitView();else enterView();}}
  else if(viewing&&(e.code==='Space'||e.key==='Backspace')){e.preventDefault();step(e.code==='Space'?1:-1);}
  else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();step(({ArrowLeft:-1,ArrowRight:1,ArrowUp:viewing?-1:-cols,ArrowDown:viewing?1:cols})[e.key]);
  }
});
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',async e=>{
  e.preventDefault();const paths=Array.from(e.dataTransfer.files,f=>api.pathOf(f)).filter(Boolean);
  if(!paths.length)return;
  try{
    if(e.target.closest('#sidebar')){
      for(const p of paths)addFavorite({name:p.split(/[\\/]/).filter(Boolean).pop()||p,path:p});
      sideTab='fav';void renderSide();
    }else if(e.target.closest('#listing')&&data&&!data.archive){
      const child=e.target.closest('.fileEntry')?.entry;const dest=child?.directory?child.path:data.dir;
      const volume=p=>(p.match(/^(?:[a-z]:|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i)?.[0]||'').replaceAll('/','\\').toLowerCase();
      const sameDrive=paths.every(p=>volume(p)===volume(dest));
      const mode=e.ctrlKey?'copy':e.shiftKey||sameDrive?'move':'copy';
      const id=data.sourceId;const result=await api.transferFiles(id,[],mode,paths,child?.directory?child.path:null);
      await reflectMoves(result);if(data?.sourceId===id)await refreshFolder();if(result?.error)throw Error(result.error);
    }else await openPath(paths[0]);
  }catch(err){failure(err);}
});
api.onBrowserDrop(async ({token,x,y})=>{
  const target=document.elementFromPoint(x/devicePixelRatio,y/devicePixelRatio);
  const id=!viewing&&data&&!data.archive&&target?.closest('#listing')?data.sourceId:null;
  const child=target?.closest('.fileEntry')?.entry;
  try{
    const result=await api.saveBrowserDrop(token,id,child?.directory?child.path:null);
    if(!result)return;
    if(result.saved.length&&data?.sourceId===id)await refreshFolder();
    if(result.error)throw Error(result.error);
    msg(String(result.saved.length)+loc(' image(s) saved',' 枚の画像を保存しました'));
  }catch(err){failure(err);}
});
api.onFullscreen(reflectFullscreen);
async function start(){
  $('quickGeneration').textContent=actionLabel('copyGeneration');
  await historyDesk.init();await setupOrganize();await setupDisplay();await setupCommands();
  resizeThumb(scale);showProperties();
  const initial=await api.startup();systemHome=initial.home;home=options.homeDir||systemHome;imported=sortSideItems(initial.favorites);
  await renderSide();
  const session=options.resume?saved('session',null):null;
  if(session?.criteria&&!historyDesk.canRestore(session.criteria.search))session.criteria.search='';
  const launch=await api.launchFile();const last=launch||(options.resume?(session?.dir||saved('lastDir',home)):home);
  await openPath(last,{restore:launch?null:session});if(launch&&data?.focus)enterView();
  if(!data && !comparePath(last,home))await openPath(home);
}
// browse.js initializes controls before starting folder navigation.

// Uses the EZ Prompt Viewer formatting and settings parsers (see ez/LICENSE).
function openGenerationPanel(meta,name){
  const dialog=document.createElement('dialog');
  dialog.id='generationDialog';
  const el=(tag,parent,text)=>{
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    parent.append(node);
    return node;
  };
  const row=(parent,style)=>{
    const node=el('div',parent);
    node.className=style;
    return node;
  };
  const button=(parent,label,run)=>{
    const b=el('button',parent,label);
    b.type='button';b.onclick=run;
    return b;
  };
  const section=label=>{
    const box=el('details',dialog);
    el('summary',box,label);box.open=true;
    return box;
  };
  const header=row(dialog,'heading');
  const titleRow=row(header,'promptCopyHeading');
  el('h2',titleRow,loc('Prompt Viewer','プロンプトビューアー'));
  const icon=(parent,label,run)=>{
    const b=el('button',parent);b.type='button';b.className='promptCopyIcon';
    return setPromptCopyIcon(b,run,label);
  };
  const copyDisplayed=()=>copyGeneration(plain('positive'),plain('negative'),plain('settings'));
  const copyAll=icon(titleRow,actionLabel('copyGeneration'),copyDisplayed);
  button(header,loc('Close','閉じる'),()=>dialog.close());
  const quick=row(dialog,'promptQuickActions');
  function viewerCopy(k){
    const origin=historyDesk.origin();
    if(origin&&k==='positive')origin.seed=seedFromSettings(plain('settings'));
    return copyText(plain(k),k,origin);
  }
  const copyFull=button(quick,actionLabel('copyGeneration'),copyDisplayed);
  const copyPrompt=button(quick,tr('プロンプトをコピー'),()=>viewerCopy('positive'));
  const copySeed=button(quick,tr('シードをコピー'),()=>copyText(seedFromSettings(plain('settings')),'Seed'));
  const part=button(quick,loc('Copy part…','部分コピー…'),()=>generationTools.partial(plain('positive'),plain('negative')));
  button(quick,loc('History','コピー履歴'),()=>generationTools.run('copyHistory'));
  if(meta.resources?.length)showDialogResources(dialog,meta.resources);
  const summary=section(loc('Summary','概要'));
  const dl=el('dl',summary);
  const fact=(key,value)=>{el('dt',dl,key);el('dd',dl,value);};
  const yes=value=>value?loc('Yes','あり'):loc('No','なし');
  const s=meta.summary;
  fact(loc('File','ファイル'),name);
  fact(loc('Type','形式'),s.type);
  fact(loc('Bytes','容量'),s.bytes.toLocaleString()+' B');
  fact(loc('Detected','検出項目'),s.detected.join(', ')||'—');
  fact('ComfyUI workflow',yes(s.comfy));fact('A1111 metadata',yes(s.a1111));
  fact(loc('Records','レコード数'),s.count);
  if(meta.provenance)fact(loc('Prompt source','プロンプトの出所'),[meta.provenance.kind,meta.provenance.source].filter(Boolean).join(' / '));
  el('h3',dialog,loc('Generation data','生成データ'));
  const tools=row(dialog,'tools');
  const checkbox=label=>{
    const wrap=el('label',tools);
    const input=el('input',wrap);input.type='checkbox';input.checked=true;
    wrap.append(label);
    input.onchange=()=>{if(formatted)render();};
    return input;
  };
  const els={removeDuplicates:checkbox(loc('Remove duplicates','重複を削除')),removeUnderscores:checkbox(loc('Replace underscores','アンダースコアを空白化'))};
  let formatted=false,editing=false;
  const fields=[];
  const draft={positive:mainPrompt(meta),negative:meta.negative||'',settings:meta.settings||''};
  const value=k=>formatted&&k!=='settings'?formatPromptText(draft[k]):draft[k];
  const plain=k=>fields.find(f=>f.key===k).editor.value;
  button(tools,loc('Format prompt','プロンプト整形'),()=>{formatted=true;render();});
  const edit=button(tools,loc('Edit','編集'),()=>{
    editing=!editing;
    edit.textContent=editing?loc('Done','編集完了'):loc('Edit','編集');
    render();if(editing)fields[0].editor.focus();
  });
  button(tools,loc('Save TXT','TXT保存'),()=>{
    const txt=['# Positive prompt',plain('positive'),'','# Negative prompt',plain('negative'),'','# Settings',plain('settings'),''].join('\n');
    const url=URL.createObjectURL(new Blob([txt],{type:'text/plain;charset=utf-8'}));
    const link=el('a',dialog);link.href=url;link.download=name.replace(/\.[^.]+$/,'')+'_metadata.txt';
    link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  for(const [key,label,copyLabel] of [
    ['positive',loc('Positive prompt','ポジティブプロンプト'),loc('Copy positive prompt','ポジティブをコピー')],
    ['negative',loc('Negative prompt','ネガティブプロンプト'),loc('Copy negative prompt','ネガティブをコピー')],
    ['settings',loc('Other metadata','その他メタデータ'),loc('Copy generation settings','生成設定をコピー')]
  ]){
    const box=section(label);box.className='promptCopyDetails';
    const copy=icon(box,copyLabel,()=>viewerCopy(key));
    const chips=key==='settings'?row(box,'chips'):null;
    const body=el('pre',box),editor=el('textarea',box);
    editor.setAttribute('aria-label',label);editor.spellcheck=false;
    editor.oninput=()=>{
      draft[key]=editor.value;updateCopyStates();
      if(chips)generationTools.params(chips,editor.value);
    };
    fields.push({key,body,editor,chips,copy});
  }
  function render(){
    for(const {key,body,editor,chips} of fields){
      const text=value(key);
      body.textContent=text||'—';editor.value=text;
      body.hidden=editing;editor.hidden=!editing;
      if(chips)generationTools.params(chips,text);
    }
    updateCopyStates();
  }
  function updateCopyStates(){
    for(const {editor,copy} of fields)copy.disabled=!editor.value.trim();
    copyPrompt.disabled=!plain('positive').trim();
    part.disabled=copyPrompt.disabled&&!plain('negative').trim();
    const seed=seedFromSettings(plain('settings'));
    copySeed.disabled=!seed;
    copySeed.title=seed?'Seed: '+seed:loc('No seed found','シードがありません');
    copyFull.disabled=copyAll.disabled=fields.every(({copy})=>copy.disabled);
  }
  function tryParse(text){try{return JSON.parse(text);}catch{return null;}}
  const onBackdrop=event=>{
    if(event.target!==dialog)return false;
    const {left,top,right,bottom}=dialog.getBoundingClientRect();
    return event.clientX<left||event.clientX>=right||event.clientY<top||event.clientY>=bottom;
  };
  let startedOnBackdrop=false;
  dialog.addEventListener('pointerdown',event=>{
    startedOnBackdrop=event.isPrimary&&event.button===0&&onBackdrop(event);
  });
  dialog.addEventListener('pointercancel',()=>{startedOnBackdrop=false;});
  dialog.addEventListener('click',event=>{
    const dismiss=startedOnBackdrop&&onBackdrop(event);
    startedOnBackdrop=false;
    if(dismiss)dialog.close();
  });
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  dialog.onclose=()=>dialog.remove();render();document.body.append(dialog);dialog.showModal();
    function formatPromptText(text) {
      if (!text || /^\(.*not found.*\)$/i.test(text.trim())) return text;
      const structured = tryParse(text.trim());
      if (structured && typeof structured === "object") return JSON.stringify(structured, null, 2);
      const lines = text.split(/\r?\n/);
      const nonEmptyLines = lines.filter((line) => line.trim());
      const totalNonEmpty = nonEmptyLines.length;
      let seenNonEmpty = 0;
      return lines.map((line) => {
        if (!line.trim()) return line;
        seenNonEmpty += 1;
        return formatPromptLine(line, totalNonEmpty, seenNonEmpty);
      }).join("\n");
    }

    function formatPromptLine(line, totalNonEmpty, index) {
      const original = line;
      const trimmed = line.trim();
      if (!trimmed || containsDoubleByteText(trimmed) || isSentenceBasedLine(trimmed)) return original;
      if (!isTagBasedLine(trimmed, totalNonEmpty)) return original;

      let working = trimmed;
      // Protect network names, paths and weights from tag formatting.
      const networks = [];
      working = working.replace(/<[^<>\n]+:[^<>\n]+>/g, token => {
        networks.push(token);
        return "\u0000" + (networks.length - 1) + "\u0000";
      });
      if (els.removeUnderscores.checked) working = working.replace(/_/g, " ");
      working = working
        .replace(/\s+/g, " ")
        .replace(/\s*,\s*/g, ", ")
        .replace(/,{2,}/g, ",")
        .replace(/\(\s+/g, "(")
        .replace(/\s+\)/g, ")")
        .replace(/\[\s+/g, "[")
        .replace(/\s+\]/g, "]")
        .replace(/\{\s+/g, "{")
        .replace(/\s+\}/g, "}")
        .replace(/\(\s*,/g, "(")
        .replace(/,\s*\)/g, ")")
        .replace(/\[\s*,/g, "[")
        .replace(/,\s*\]/g, "]")
        .replace(/\{\s*,/g, "{")
        .replace(/,\s*\}/g, "}")
        .trim();

      let parts = working.split(",").map((part) => part.trim()).filter(Boolean);
      if (els.removeDuplicates.checked) {
        const seen = new Set();
        parts = parts.filter((part) => {
          const key = part.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      working = parts.join(", ").replace(/\s+/g, " ").trim();
      if (!working) return "";
      if (index < totalNonEmpty) working = working.replace(/,+$/g, "") + ",";
      else working = working.replace(/,+$/g, "");
      return working.replace(/\u0000(\d+)\u0000/g, (token, n) => networks[n] ?? token);
    }

    function containsDoubleByteText(text) {
      return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(text);
    }

    function isSentenceBasedLine(text) {
      if (/[.!?]/.test(text)) return true;
      const chunks = text.split(",").map((part) => part.trim()).filter(Boolean);
      if (!chunks.length) return false;
      return chunks.every((chunk) => /^(a|an|the|this|that|these|those|my|your|his|her|their|our)\b/i.test(chunk) && chunk.split(/\s+/).length >= 3);
    }

    function isTagBasedLine(text, totalNonEmpty) {
      if (/[,_()[\]{}:]/.test(text) && !/[.!?;]/.test(text)) return true;
      const words = text.split(/\s+/).filter(Boolean);
      if (totalNonEmpty > 1 && words.length <= 4 && words.every((word) => /^[\w./:+-]+$/.test(word))) return true;
      return false;
    }




}
