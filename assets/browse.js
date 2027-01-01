'use strict';
const savedOptions=saved('options',{});
const options=Object.assign({resume:true,homeDir:'',perDir:true,prefetch:true,retain:true,instant:true,hideCursor:true,defaultZoom:'fit',resizeMode:savedOptions.reduce===false?'both':'reduce',resetZoom:true,clickZoom:true,panSpeed:1,showZoomPixels:false,openViewFullscreen:false,wrapImages:false,autoLookup:true,modelDir:''},savedOptions);
let systemHome='',lastLayout=null,sessionTimer;
const folderSort=saved('folderSort',{}),collator=new Intl.Collator('ja',{numeric:true,sensitivity:'base'});
for(const ext of knownTypes)$('format').add(new Option(formatLabel(ext),ext));
function criteria(){return {search:$('search').value,format:$('format').value,sort:$('sort').value,desc:$('direction').dataset.desc==='1',group:$('group').value,marked:$('markedOnly').checked,stars:$('starFilter').value,label:$('labelFilter').value,recursive:$('recursive').checked,min:$('minKB').value,max:$('maxKB').value};}
function setCriteria(c){
  for(const [id,value] of Object.entries({search:c.search||'',starFilter:c.stars||'',labelFilter:c.label||'',format:fileTypes.has(c.format)?c.format:'',sort:c.sort||'created',group:c.group||'',minKB:c.min||'',maxKB:c.max||''}))$(id).value=value;
  $('markedOnly').checked=!!c.marked;$('recursive').checked=!!c.recursive;setDirection(!!c.desc);
}
function setDirection(desc){$('direction').dataset.desc=desc?'1':'0';$('direction').textContent=desc?tr('降順 ↓'):tr('昇順 ↑');}
function rowStat(r,dir=data.dir){
  const file=dir.replace(/[\\/]$/,'')+'\\'+r.name;
  return {key:JSON.stringify([file.toLowerCase(),r.bytes,r.modified]),bytes:r.bytes,created:r.created,modified:r.modified};
}
function prepareCatalog(next,restore,search){
  generationTools.resetSearchCache();
  const last=options.perDir?folderSort[next.dir.toLowerCase()]:saved('globalSort',null);
  setCriteria({...((restore)||{...last,recursive:$('recursive').checked}),search});
  data={...next,sourceId:next.id,all:next.rows.map((r,index)=>{
    const lower=r.name.toLowerCase();
    return {...r,index,lower,key:reviewKey(next.dir+'\\'+r.name),ext:formatGroup(lower)};
  }),orderKey:null};
  project();
}
function project(){
  const c=criteria(),orderKey=JSON.stringify([c.sort,c.desc,c.group]);
  if(data.orderKey!==orderKey){
    const day=t=>new Date(t).toLocaleDateString('sv-SE');
    for(const r of data.all)r.group=c.group==='day'?day(r.created):c.group==='ext'?r.ext:'';
    const order=c.desc?-1:1;
    data.ordered=data.all.slice().sort((a,b)=>{
      const group=c.group?collator.compare(a.group,b.group):0;
      const value=c.sort==='name'?collator.compare(a.name,b.name):c.sort==='ext'?collator.compare(a.ext,b.ext):a[c.sort]-b[c.sort];
      return group*order || value*order || collator.compare(a.name,b.name);
    });
    data.orderKey=orderKey;
  }
  const words=c.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const min=c.min===''?0:Number(c.min)*1024,max=c.max===''?Infinity:Number(c.max)*1024;
  data.visible=data.ordered.filter(r=>(!c.format||r.ext===c.format)&&r.bytes>=min&&r.bytes<=max&&reviewPasses(reviewOf(r),c)&&words.every(w=>r.lower.includes(w)));
  drawFolderEntries();data.visibleBytes=0;data.files=data.visible.map(r=>{data.visibleBytes+=r.bytes||0;return r.name;});data.id=crypto.randomUUID();lastLayout=null;
}
function applyList({editedIndex=null,keepScroll=false}={}){
  if(!data)return;
  const keepView=viewing && editedIndex!==null;
  const original=keepView?{name:data.files[focusBeforeView.index],top:focusBeforeView.top}:null;
  if(viewing)exitView();
  const snap=snapshot(),old=data.visible;
  const oldThumbs=[...thumbs],oldMeta=[...metaCache];
  project();const positions=new Map(data.visible.map((r,i)=>[r.index,i]));
  stats.clear();metaCache.clear();thumbs.clear();
  for(const [i,t] of oldThumbs){
    const at=positions.get(old[i].index);
    if(at!==undefined)thumbs.set(at,t);else if(t.src)URL.revokeObjectURL(t.src);
  }
  for(const [i,m] of oldMeta){const at=positions.get(old[i].index);if(at!==undefined)metaCache.set(at,m);}
  tiles.clear();$('space').replaceChildren();
  const i=data.files.indexOf(snap.name);
  $('view').disabled=!data.files.length;$('empty').textContent=data.files.length||$('folderEntries').childElementCount?'':tr('一致する画像はありません');
  $('listing').scrollTop=i<0&&!keepScroll?0:snap.top;draw();const target=editedIndex!==null?Math.min(editedIndex,data.files.length-1):i<0?(data.files.length?0:-1):i;
  choose(target,{reveal:target>=0});updateStatus();
  if(keepView && target>=0){enterView();const previous=data.files.indexOf(original.name);if(previous>=0)focusBeforeView={index:previous,top:original.top};}
}
function gridLayout(columns,height){
  if(lastLayout?.cols===columns && lastLayout.rowHeight===height)return lastLayout;
  const groups=[],grouping=$('group').value,lead=folderCount,tail=$('folderEntries').childElementCount-lead;
  if(!grouping){
    lastLayout={cols:columns,rowHeight:height,groups,height:Math.ceil((lead+data.files.length+tail)/columns)*height,column:i=>(lead+i)%columns,y:i=>Math.floor((lead+Math.max(0,i))/columns)*height,range:(a,b)=>[Math.max(0,Math.floor(a/height)*columns-lead),Math.min(data.files.length,Math.max(0,Math.ceil(b/height)*columns-lead))]};return lastLayout;
  }
  const ys=[],xs=[];let top=Math.ceil(lead/columns)*height;
  for(let i=0;i<data.visible.length;){
    const begin=i,label=data.visible[i].group;while(i<data.visible.length&&data.visible[i].group===label)i++;
    groups.push({top,label:label+'　'+(i-begin)+tr(' 枚')});top+=28;
    for(let j=begin;j<i;j++){ys[j]=top+Math.floor((j-begin)/columns)*height;xs[j]=(j-begin)%columns;}
    top+=Math.ceil((i-begin)/columns)*height;
  }
  function lower(y){let lo=0,hi=ys.length;while(lo<hi){const mid=(lo+hi)>>1;if(ys[mid]<y)lo=mid+1;else hi=mid;}return lo;}
  lastLayout={cols:columns,rowHeight:height,groups,height:top+Math.ceil(tail/columns)*height,tailTop:top,column:i=>xs[i],y:i=>ys[i]||0,range:(a,b)=>[lower(a-height+1),lower(b)]};return lastLayout;
}
function drawHeaders(layout,list){
  const space=$('space');
  if(!layout.groups.length)return;
  space.querySelectorAll('.groupHead').forEach(el=>el.remove());
  for(const g of layout.groups)if(g.top+28>=list.scrollTop && g.top<list.scrollTop+list.clientHeight){
    const h=document.createElement('div');h.className='groupHead';h.style.top=g.top+'px';h.textContent=g.label;space.append(h);
  }
}
window.addEventListener('storage',({key})=>{
  if(key==='folderSort')Object.assign(folderSort,saved(key,{}));
});
function changeSort(){
  const c=criteria(),sort={sort:c.sort,desc:c.desc,group:c.group};
  if(data){folderSort[data.dir.toLowerCase()]=sort;put('folderSort',{...saved('folderSort',{}),[data.dir.toLowerCase()]:sort});}put('globalSort',sort);applyList();
}
function refreshFolder(){
  if(!data)return;
  childrenCache.clear();return openPath(data.dir,{restore:snapshot(),refresh:true});
}
let folderRefresh=null;
function updateChangedCatalog(next){
  const previous=data,list=$('listing'),top=list.scrollTop,propertyTop=$('properties').scrollTop;
  const picked=batchScope===data.id?Array.from(batchIndices,i=>data.files[i]):[];
  const entries=batchScope===data.id?[...batchEntries]:[];
  const anchor=typeof batchAnchor==='number'?data.files[batchAnchor]:batchAnchor;
  const primary=entrySelection?.path??data.files[selected];
  const treeChanged=JSON.stringify(next.dirs)!==JSON.stringify(data.dirs);
  next.reviews=data.reviews;
  prepareCatalog(next,criteria(),$('search').value);
  const positions=new Map(data.files.map((name,i)=>[name,i]));
  function relocate(cache){
    const former=[...cache];cache.clear();
    for(const [i,value] of former){
      const row=previous.visible[i],target=positions.get(row.name),current=data.visible[target];
      if(current&&current.bytes===row.bytes&&current.modified===row.modified&&!value.error)cache.set(target,value);
      else if(value.src)URL.revokeObjectURL(value.src);
    }
  }
  relocate(thumbs);relocate(metaCache);stats.clear();
  tiles.clear();$('space').replaceChildren();
  $('view').disabled=!data.files.length;
  $('empty').textContent=data.files.length||$('folderEntries').childElementCount?'':tr('このフォルダーに表示できる画像はありません');
  resetPicked();
  const entryPaths=new Set(Array.from($('folderEntries').children,b=>b.dataset.path));
  const pickedKey=key=>positions.get(key)??(entryPaths.has(key)?key:null);
  for(const name of picked){const i=positions.get(name);if(i!==undefined)batchIndices.add(i);}
  for(const path of entries)if(entryPaths.has(path))batchEntries.add(path);
  batchAnchor=pickedKey(anchor);
  if(!previous.files.length&&!primary&&data.files.length){batchAnchor=0;batchIndices.add(0);}
  draw();list.scrollTop=top;draw();focusPicked(pickedKey(primary));$('properties').scrollTop=propertyTop;
  if(treeChanged){childrenCache.clear();void renderSide();}
}
function pollFolderChanges(){
  if(!data||data.archive||viewing||document.hidden||openingFolder||folderRefresh||deleteBusy||maintenancePaused||itemDrag||
     !$('contextMenu').hidden||document.querySelector('dialog[open], :popover-open, #listing input, .marquee:not([hidden])'))return;
  folderRefresh=api.refreshChanged(data.sourceId,$('recursive').checked)
    .then(next=>{if(next)updateChangedCatalog(next);})
    .catch(err=>console.warn('Could not refresh the folder',err))
    .finally(()=>{folderRefresh=null;});
}
function toggleMark(){
  editSelected('checked');
}
$('direction').onclick=()=>{setDirection(!criteria().desc);changeSort();};
for(const id of ['sort','group'])$(id).onchange=changeSort;
for(const id of ['format','minKB','maxKB','markedOnly','starFilter','labelFilter'])$(id).addEventListener('input',applyList);
const search=$('search'),searchHistoryPopup=$('quickSearchHistory');
let searchEdited=false;
const searchField=$('searchField'),genQuery=$('generationQuery');
const scopes=[['file',loc('Filename','画像名')],['prompts',loc('Prompts','両方のプロンプト')],['positive',loc('Positive','ポジティブ')],['negative',loc('Negative','ネガティブ')],['Model','Model'],['LoRA','LoRA'],['Seed',loc('Seed','シード')],['settings',loc('Settings','生成設定')],['any',loc('All generation data','生成情報全体')]];
for(const [id,text] of scopes)searchField.add(new Option(text,id));
searchField.title=searchField.ariaLabel=loc('Search field','検索対象');
genQuery.placeholder=loc('Search with Enter','Enterで検索');
genQuery.ariaLabel=$('runGenQuery').title=loc('Search generation data in the current list','現在の一覧で生成情報を検索');
function showSearchField(){
  const file=searchField.value==='file';
  // Do not leave a hidden filename filter in front of generation searches.
  if(!file&&search.value){commitSearch();search.value='';applyList()}
  search.hidden=!file;genQuery.hidden=$('runGenQuery').hidden=file;
  searchField.title=searchField.selectedOptions[0].text;
  (file?search:genQuery).focus();
}
searchField.onchange=showSearchField;
function searchGeneration(){
  if(!data?.visible.length)return msg(loc('No images in the current list.','現在の一覧に画像がありません。'));
  generationTools.explore('promptSearch',{scope:searchField.value,text:genQuery.value.trim(),run:true});
  if(!historyDesk.config.rememberQuery)genQuery.value='';
}
$('runGenQuery').onclick=searchGeneration;
genQuery.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();searchGeneration()}};
function commitSearch(){
  if(!searchEdited)return;
  searchEdited=false;
  historyDesk.add('search',search.value.trim());
}
search.addEventListener('input',()=>{searchEdited=true;applyList();});
search.addEventListener('blur',commitSearch);
search.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.isComposing){e.preventDefault();commitSearch();}
});
searchHistoryPopup.addEventListener('beforetoggle',e=>{
  if(e.newState!=='open')return;
  searchHistoryPopup.replaceChildren();
  const recent=historyDesk.recent('search');
  for(const {text,scope='file'} of recent){
    const prefix=scope==='file'?'':(scopes.find(([id])=>id===scope)?.[1]||scope)+' · ';
    searchHistoryPopup.append(button(prefix+text,()=>{
      searchHistoryPopup.hidePopover();searchField.value=scope;showSearchField();
      if(scope!=='file'){genQuery.value=text;searchGeneration();return}
      search.value=text;searchEdited=true;commitSearch();applyList();
    }));
  }
  if(!recent.length){
    const empty=document.createElement('p');empty.textContent=tr('検索履歴はありません');searchHistoryPopup.append(empty);
  }
  const bounds=$('quickSearch').getBoundingClientRect();
  searchHistoryPopup.style.left=Math.max(4,Math.min(innerWidth-Math.min(300,innerWidth-8)-4,bounds.left))+'px';
  searchHistoryPopup.style.top=(bounds.bottom+3)+'px';
});
$('clearSearchHistory').onclick=()=>historyDesk.clearSearch();
$('recursive').onchange=refreshFolder;$('refresh').onclick=refreshFolder;
function closeMenu(){$('contextMenu').hidden=true;}
$('listing').addEventListener('contextmenu',e=>{
  e.preventDefault();const tile=e.target.closest('.tile'),menu=$('contextMenu');menu.replaceChildren();
  function add(label,fn){menu.append(button(label,()=>{closeMenu();fn();}));}
  if(tile){const i=Number(tile.dataset.index);if(!batchHas(i))pickItem(i);void selectionMenu(e);return;}
  else{for(const id of ['all','imagesOnly','invert'])add(actionLabel(id)+'    '+bindings[id],()=>runCommand(id));menu.append(document.createElement('hr'));add(actionLabel('newFolder'),()=>runCommand('newFolder'));add(actionLabel('paste'),()=>runCommand('paste'));add(actionLabel('zipFolder'),()=>runCommand('zipFolder'));add(actionLabel('explore'),()=>api.exploreDir(data.dir).catch(failure));for(const id of ['format','sort','group'])add($(id).getAttribute('aria-label')+'…',()=>{$(id).focus();$(id).showPicker?.();});add(tr('サムネイルサイズ'),()=>$('size').focus());}
  add(tr('更新 (F5)'),refreshFolder);menu.hidden=false;menu.style.left=Math.min(e.clientX,innerWidth-menu.offsetWidth)+'px';menu.style.top=Math.min(e.clientY,innerHeight-menu.offsetHeight)+'px';
});
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#contextMenu'))closeMenu();});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape')closeMenu();
  if(document.querySelector('dialog[open]'))return;
  if(e.ctrlKey&&e.key.toLowerCase()==='f'){e.preventDefault();if(viewing)exitView();const input=search.hidden?genQuery:search;input.focus();input.select();}
  if(e.key==='F5'){e.preventDefault();void refreshFolder();}
  if(!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.repeat&&!e.target.matches('input,select,textarea')){

    if(/^[0-5]$/.test(e.key))editSelected('rating',Number(e.key));
  }
});
function saveSession(){historyDesk.diskSession();}
window.addEventListener('beforeunload',()=>{commitSearch();saveSession();});
$('listing').addEventListener('scroll',()=>{clearTimeout(sessionTimer);sessionTimer=setTimeout(saveSession,350);});
for(const [id,value] of Object.entries(options)){
  const input=$(id);if(!input)continue;
  if(typeof value==='boolean')input.checked=value;else input.value=value;
  input.onchange=()=>{options[id]=input.type==='checkbox'?input.checked:input.type==='range'?input.valueAsNumber:input.value;put('options',{...saved('options',{}),[id]:options[id]});
    if(id==='homeDir')home=options.homeDir||systemHome;
    if(id==='autoLookup'||id==='modelDir')displayResources(shownResources);
    if(viewing){
      if(id==='defaultZoom'||id==='resizeMode')resetViewZoom();
      sizeImage();
    }
  };
}
$('options').onclick=()=>{historyDesk.cacheInfo();$('cacheLimit').disabled=true;$('applyLimit').disabled=true;$('prefs').showModal();void dbSummary().catch(failure).finally(()=>{$('cacheLimit').disabled=false;$('applyLimit').disabled=!!job;});};
for(const [pick,id] of [['pickHome','homeDir'],['pickModels','modelDir']])$(pick).onclick=async()=>{const path=await api.pick();if(path){$(id).value=path;$(id).onchange();}};
start().catch(failure);
setInterval(pollFolderChanges,250);
