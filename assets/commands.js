'use strict';
const loc=(en,ja)=>language==='ja'?ja:en;
const helpURL='https://github.com/ukr8b3g-cmyk/EZ-Prompt-Browser-Rust#readme';
let externalEditor='';
const commandNames={
 favorite:['Add to Favorites','お気に入りに追加'],viewImage:['Open in Viewer','ビューアーで開く'],batch:['Batch rename…','一括リネーム…'],copyPrompt:['Copy Positive Prompt','ポジティブプロンプトをコピー'],copySeed:['Copy Seed','シードをコピー'],promptView:['Open in Prompt Viewer','プロンプトビューで開く'],imagesOnly:['Select images only','画像だけ選択'],invert:['Invert selection','選択を反転'],newFolder:['New folder…','新しいフォルダー…'],copyFiles:['Copy files','ファイルをコピー'],paste:['Paste into folder','フォルダーに貼り付け'],all:['Select all','すべて選択'],explore:['Open in File Explorer','エクスプローラーで開く'],zip:['Create ZIP…','ZIP に圧縮…'],zipFolder:['Archive current folder…','現在のフォルダーを ZIP に圧縮…'],rename:['Rename…','名前の変更…'],filename:['Copy file name','ファイル名をコピー'],open:['Open image or archive…','画像・書庫を開く…'],folder:['Open folder…','フォルダーを開く…'],print:['Print image…','画像を印刷…'],send:['Send to','送る'],cut:['Cut','切り取り'],copy:['Copy to folder…','フォルダーへコピー…'],move:['Move to folder…','フォルダーへ移動…'],permanent:['Permanently delete…','完全に削除…'],delete:['Delete…','削除…'],editor:['Open in external editor','外部エディターで開く'],slides:['Start / stop slideshow','スライドショー開始・停止'],film:['Toggle filmstrip','フィルムストリップ切替'],settings:['Settings…','設定…'],compare:['Compare Selected Images','選択画像を比較'],rating:['Rating','星評価'],color:['Color label','色ラベル'],zoom:['Zoom','ズーム'],check:['Toggle check','チェック切替'],actual:['Actual size','実寸'],fit:['Fit image','画面に合わせる'],width:['Fit width','幅に合わせる'],height:['Fit height','高さに合わせる'],in:['Zoom in','拡大'],out:['Zoom out','縮小']};
const defaultBindings={imagesOnly:'Ctrl+Shift+A',invert:'Ctrl+I',newFolder:'Ctrl+Shift+N',copyFiles:'Ctrl+C',paste:'Ctrl+V',all:'Ctrl+A',rename:'F2',open:'Ctrl+O',print:'Ctrl+P',cut:'Ctrl+X',permanent:'Shift+Delete',delete:'Delete',copy:'Alt+C',move:'Alt+M',slides:'Ctrl+S',film:'F8',settings:'Alt+O',check:'M'};
const generationCommands=['promptSearch','sameGeneration','groupGeneration','promptDiff','partialPrompt','copyHistory'];
Object.assign(commandNames,{
  copyGeneration:['Copy all generation data','生成情報をすべてコピー'],
  promptSearch:['Search prompts…','プロンプト検索…'],sameGeneration:['Find matching settings…','同じ生成条件の画像を検索…'],
  groupGeneration:['Group by generation settings…','生成条件でグループ化…'],promptDiff:['Compare prompts…','プロンプト差分比較…'],
  partialPrompt:['Copy part of a prompt…','プロンプト部分コピー…'],copyHistory:['Copy history…','コピー履歴…'],
  resize:['Batch resize…','一括リサイズ…'],convert:['Convert format…','ファイル形式変換…'],timestamps:['Adjust timestamps…','タイムスタンプ変更…'],
  annotate:['Categories, tags & notes…','カテゴリー・タグ・メモ…'],library:['Browse categories…','カテゴリー一覧…'],
  addBasket:['Add to Image Basket','バスケットに追加'],basket:['Image Basket…','イメージバスケット…'],
  histogram:['Histogram','ヒストグラム'],navigator:['Navigator','ナビゲーター'],
  configureEditor:['Configure external editor…','外部エディターの設定…'],
  help:['GitHub Help','GitHubでヘルプを開く'],
  about:['About EZ Prompt Browser Rust','EZ Prompt Browser Rustについて'],
  openAssociated:['Open with the Windows default app','Windowsの既定のアプリで開く'],
  editFavorite:['Rename favorite…','お気に入りの名前を変更…'],
  removeFavorite:['Remove from Favorites','お気に入りから外す'],
  nextImage:['Next image','次の画像'],
  previousImage:['Previous image','前の画像'],
  firstImage:['First image','最初の画像'],
  lastImage:['Last image','最後の画像']
});
for(let n=0;n<=5;n++)defaultBindings['rating'+n]='Ctrl+'+n;
const viewImageBindings={nextImage:'PageDown',previousImage:'PageUp',firstImage:'Home',lastImage:'End'};
const viewZoomBindings={in:'Num +',out:'Num -',actual:'Num /',fit:'Num *'};
const addedBindings={
 copyGeneration:'Ctrl+Alt+G',copyPrompt:'Ctrl+Shift+C',copySeed:'Ctrl+Alt+C',promptView:'Ctrl+Shift+P',copyHistory:'Ctrl+Shift+H',promptSearch:'Ctrl+Shift+F',promptDiff:'Ctrl+Shift+D',
 ...viewImageBindings,...viewZoomBindings,compare:'Ctrl+Alt+R',editor:'Ctrl+Alt+X',help:'F1'};
Object.assign(defaultBindings,addedBindings);
const savedBindings=saved('commandKeys',{});
const bindings=Object.assign({},defaultBindings,savedBindings);
for(const [id,key] of Object.entries(addedBindings)){
 if(!Object.hasOwn(savedBindings,id)&&Object.values(savedBindings).includes(key))bindings[id]='';
}
function actionLabel(id){if(/^rating[0-5]$/.test(id))return '★ '+id.slice(-1);if(id.startsWith('color:'))return labelNames[id.slice(6)]||loc('Clear','解除');return commandNames[id]?loc(...commandNames[id]):id;}
const contextIcons={
 promptSearch:'prompt',sameGeneration:'image',groupGeneration:'tag',promptDiff:'compare',partialPrompt:'copy',copyHistory:'copy',
 viewImage:'image',compare:'compare',explore:'explore',copyGeneration:'copy',copyPrompt:'copy',copySeed:'copy',promptView:'prompt',
 all:'select',imagesOnly:'image',invert:'invert',favorite:'favorite',editFavorite:'rename',removeFavorite:'unfavorite',
 check:'select',rating:'favorite',color:'color',cut:'cut',copyFiles:'copy',paste:'paste',
 delete:'delete',rename:'rename',newFolder:'new_folder',copy:'folder_copy',move:'folder_move',zip:'zip',
 resize:'image',convert:'image',timestamps:'edit',annotate:'tag',addBasket:'favorite',basket:'folder',library:'tag',
 batch:'rename',editor:'external',openAssociated:'external',send:'send',print:'print',filename:'copy'
};
function contextIcon(id){
 return contextIcons[id]||(/^rating[0-5]$/.test(id)?'favorite':id.startsWith('color:')?'color':undefined);
}
function commandRows(){return viewing?[data?.visible[selected]].filter(Boolean):selectedRows();}
function available(id){
 if(id==='copyHistory')return true;
 if(id==='promptSearch'||id==='groupGeneration')return !!data?.visible.length;
 if(id==='sameGeneration')return !!data?.visible[selected]&&!entrySelection&&selectedIds().length===1;
 if(id==='promptDiff')return !viewing&&!batchEntries.size&&selectedRows().length>=2;
 if(id==='partialPrompt')return selected>=0&&!entrySelection&&selectedIds().length===1&&(promptMetaLoading||!!positiveCopy||!!$('negative').textContent);
 if(id==='basket'||id==='library')return true;
 if(['resize','convert','timestamps','annotate','addBasket','batch'].includes(id))return !!data&&!data.archive&&(viewing||!batchEntries.size)&&commandRows().length>0;
 if(Object.hasOwn(viewImageBindings,id))return viewing&&selected>=0;
 if(['histogram','navigator','open','folder','settings','configureEditor','film','help','about'].includes(id))return true;
 if(id==='openAssociated')return Boolean(entrySelection&&!entrySelection.directory&&!isBrowserArchive(entrySelection.name)&&selectedIds().length===1);
 if(id==='editor')return !data?.archive&&!entrySelection&&commandRows().length===1&&selectedIds().length===1;
 if(id==='newFolder'||id==='paste'||id==='zipFolder')return !!data&&!data.archive;
 if(['all','invert','imagesOnly'].includes(id))return !!data&&!viewing;
 if(['copyFiles','cut','zip','delete','permanent','copy','move','send'].includes(id))return !!data&&!data.archive&&selectedIds().length>0;
 if(id==='explore')return !!data&&selectedIds().length<=1;
 if(entrySelection&&['filename','rename'].includes(id))return selectedIds().length===1;
 if(id==='favorite')return !!data&&selectedIds().length===1;
 if(!viewing&&batchEntries.size&&(id==='batch'||id==='compare'||id==='check'||id==='rating'||id==='color'||id.startsWith('rating')||id.startsWith('color:')))return false;
 if(['rename','filename','editor','print','viewImage'].includes(id)&&data&&selectedIds().length>1)return false;
 if(id==='compare')return !viewing&&selectedRows().length>=2;
 if(id==='copyGeneration'||id==='copyPrompt'||id==='copySeed'||id==='promptView'){
   if(selected<0||entrySelection||selectedIds().length!==1)return false;
   if(promptMetaLoading)return true;
   if(id==='copyGeneration')return !$('quickGeneration').disabled;
   if(id==='copyPrompt')return Boolean(positiveCopy);
   if(id==='copySeed')return Boolean(seedCopy);
   return !$('generationOpen').disabled;
 }
 if(['cut','copy','move','delete','send','editor','rename'].includes(id)&&data?.archive)return false;
 if(['in','out','actual','fit','width','height','zoom'].includes(id)&&!viewing)return false;
 return selected>=0;
}
let slideTimer,sliding=false;
function stopSlides(){sliding=false;clearTimeout(slideTimer);}
function slideReady(img){
 if(!sliding)return;
 clearTimeout(slideTimer);
 const effect=saved('slideEffect','fade'),next=effect==='auto'?(Math.random()<.5?'fade':'slide'):effect;
 if(next!=='cut')img.animate(next==='fade'?[{opacity:.3},{opacity:1}]:[{translate:'3% 0',opacity:.65},{translate:'0 0',opacity:1}],{duration:200});
 slideTimer=setTimeout(()=>{
   if(!sliding||!viewing)return;
   if(selected+1<data.visible.length)step(1);
   else if(saved('slideLoop',false)&&data.visible.length>1)choose(0);
   else stopSlides();
 },1000*Math.max(.5,Number(saved('slideSeconds',3))||3));
}
function filmIndices(){
 if(!viewing||!saved('filmEnabled',false)||selected<0)return [];
 return Array.from({length:Math.min(data.visible.length,selected+5)-Math.max(0,selected-4)},(_,j)=>Math.max(0,selected-4)+j);
}
function paintFilmThumb(i){const img=$('filmstrip').querySelector('[data-frame="'+i+'"] img'),src=thumbs.get(i)?.src;if(img&&src)img.src=src;}
function drawFilmstrip(){
 const strip=$('filmstrip'),indices=filmIndices();strip.replaceChildren();strip.hidden=!indices.length;$('filmToggle').setAttribute('aria-expanded',String(!strip.hidden));$('center').classList.toggle('withFilm',!!indices.length);
 for(const i of indices){const b=button('',()=>choose(i),data.files[i]),img=document.createElement('img');img.alt=data.files[i];b.dataset.frame=i;b.setAttribute('aria-pressed',String(i===selected));b.append(img);strip.append(b);paintFilmThumb(i);}
 if(indices.length)pump();
}
function showBrowsePreview(){
 const el=$('browsePreview');el.hidden=viewing||selected<0||!saved('browsePreviewEnabled',false);
 if(el.hidden)el.removeAttribute('src');else el.src=imgURL(selected);
}
let deleteBusy=false;
async function deleteSelection(permanent=false){
 if(deleteBusy||!data)return;
 let ids=selectedIds();
 if(!ids.length)return;
 const dir=data.dir,openGeneration=opening;
 const regularRows=ids.every(Number.isInteger);
 const idSet=new Set(ids);
 const selectedRowsByKey=regularRows?new Map(data.visible.filter(row=>idSet.has(row.index)).map(row=>[row.key,row])):null;
 deleteBusy=true;
 try{
  const sourceBeforeRefresh=data.sourceId;
  if(folderRefresh)await folderRefresh;
  if(opening!==openGeneration||!comparePath(data?.dir,dir))return;
  if(data.sourceId!==sourceBeforeRefresh){
   if(!regularRows){msg(loc('Selection changed. Try again.','選択が変わりました。もう一度お試しください。'));return;}
   ids=data.all.filter(row=>{
    const previous=selectedRowsByKey.get(row.key);
    return previous&&previous.bytes===row.bytes&&previous.modified===row.modified;
   }).map(row=>row.index);
   if(ids.length!==selectedRowsByKey.size){msg(loc('Selection changed. Try again.','選択が変わりました。もう一度お試しください。'));return;}
  }
  const source=data.sourceId,index=selected,wasView=viewing;
  const res=await api.removeImages(source,ids,permanent);
  if(!res)return;
  if(res.removed.length){
   const removed=new Set(res.removed.map(reviewKey));
   if(opening===openGeneration&&data?.sourceId===source){
    for(const key of removed)data.reviews.delete(key);
    if(regularRows){
     data.all=data.all.filter(row=>!removed.has(row.key));
     data.orderKey=null;
     applyList({editedIndex:Math.max(index,0),keepScroll:true});
    }
   }
   try{
    const db=await selectionDB;
    await new Promise((ok,fail)=>{
     const tx=db.transaction('files','readwrite'),store=tx.objectStore('files');
     for(const key of removed)store.delete(key);
     tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);
    });
   }catch(e){failure(e);}
   if(!regularRows&&opening===openGeneration&&data?.sourceId===source){
    if(viewing)exitView();
    batchIndices.clear();
    await refreshFolder();
    if(comparePath(data?.dir,dir)){
     choose(Math.min(index,data.files.length-1),{reveal:true});
     if(wasView&&selected>=0)enterView();
    }
   }
  }
  msg(String(res.removed.length)+loc(' deleted',' 件削除')+(res.error?' ／ '+res.error:''));
 }finally{deleteBusy=false;}
}
const itemActions=['cut','copyFiles','paste','newFolder','rename','delete','permanent','copy','move','zip','explore','filename'];
function promptItemName(path,action,initialValue){
 const d=document.createElement('dialog'),form=document.createElement('form'),label=document.createElement('label'),input=document.createElement('input');
 form.method='dialog';label.textContent=actionLabel(action);input.required=true;input.value=initialValue??(action==='rename'?path.split(/[\\/]/).pop():'');
 label.append(input);form.append(label);
 const ok=document.createElement('button');ok.textContent=loc('Save','保存');ok.value='ok';form.append(ok);
 const cancel=button(loc('Cancel','キャンセル'),()=>d.close());cancel.type='button';form.append(cancel);d.append(form);document.body.append(d);
 return new Promise(resolve=>{d.onclose=()=>{const value=d.returnValue==='ok'?input.value:null;d.remove();resolve(value);};d.showModal();input.select();});
}
async function sidebarCommand(path,action){
 if(action==='explore')return (await api.isDir(path)?api.exploreDir(path):api.shellItem(path,'explore'));
 if(action==='filename')return copyText(path.split(/[\\/]/).pop());
 if(action==='zip')return archiveDialog(null,data?.sourceId,[],path);
 const value=['newFolder','rename'].includes(action)?await promptItemName(path,action):null;
 if(value===null&&['newFolder','rename'].includes(action))return;
 const result=await api.shellItem(path,action,value);
 if(result?.moves)await reflectMoves(result);
 if(['cut','copyFiles'].includes(action))return;
 if(result?.error)failure(Error(result.error));
 if(result?.removed?.length){
   const db=await selectionDB;
   await new Promise((ok,fail)=>{const tx=db.transaction('files','readwrite');for(const p of result.removed)tx.objectStore('files').delete(reviewKey(p));tx.oncomplete=ok;tx.onabort=()=>fail(tx.error);});
 }
 childrenCache.clear();
 if(data&&!await api.isDir(data.dir)&&!data.archive){
   let dir=data.parent;while(dir&&!await api.isDir(dir)){const next=dir.replace(/[\\/][^\\/]+[\\/]?$/,'');if(next===dir)break;dir=next.length===2?next+'\\':next;}
   await openPath(dir||home);
 }else if(data)await refreshFolder();
}
async function sidebarMenu(path,e){
 const folder=await api.isDir(path),root=folder&&(/^[a-z]:[\\/]?$/i.test(path)||/^\\\\[^\\]+\\[^\\]+\\?$/.test(path));
 const command=id=>({id:'side:'+JSON.stringify([path,id]),label:actionLabel(id)+(bindings[id]?'    '+bindings[id]:''),icon:contextIcon(id),enabled:!root||!['delete','rename','cut','move'].includes(id)});
 const items=[command('explore'),command('filename'),{separator:true},command('cut'),command('copyFiles')];
 if(folder)items.push(command('paste'),command('newFolder'));
 items.push(command('rename'),command('delete'),{separator:true},command('copy'),command('move'),command('zip'));
 if(sideTab==='fav')items.push({separator:true},{id:'rename-favorite:'+path,label:actionLabel('editFavorite'),icon:contextIcon('editFavorite')},{id:'unfavorite:'+path,label:actionLabel('removeFavorite'),icon:contextIcon('removeFavorite')});
 else items.push({separator:true},{id:'favorite-path:'+path,label:actionLabel('favorite'),icon:contextIcon('favorite')});
 await api.commandsMenu(items,e.clientX,e.clientY);
}
async function runCommand(id){
 try{
 if(id.startsWith('side:'))return await sidebarCommand(...JSON.parse(id.slice(5)));
 if(id.startsWith('favorite-path:')){
   const path=id.slice('favorite-path:'.length);
   return addFavorite({path,name:path.split(/[\\/]/).filter(Boolean).pop()||path});
 }
 if(id.startsWith('rename-favorite:')){
   const path=id.slice('rename-favorite:'.length),key=reviewKey(path);
   const item=visibleFavorites().find(f=>reviewKey(f.path)===key);
   if(!item)return;
   const value=(await promptItemName(path,'editFavorite',item.name))?.trim();
   if(value){put('favoriteNames',{...saved('favoriteNames',{}),[key]:value});await renderSide();}
   return;
 }
 if(id.startsWith('unfavorite:')){const path=id.slice(11);extras=saved('favorites',[]).filter(f=>!comparePath(f.path,path));put('favorites',extras);put('hiddenFavorites',[...new Set([...saved('hiddenFavorites',[]),reviewKey(path)])]);return renderSide();}
 if(id.startsWith('folder-explorer:'))return await api.exploreDir(id.slice(16));
 if(id.startsWith('folder-zip:'))return archiveDialog(id.slice(11),data?.sourceId,[]);
 if(id==='favorite'){if(!available(id))return;if(entrySelection)addFavorite(entrySelection);else if(data?.visible[selected])addFavorite({name:data.files[selected].split(/[\\/]/).pop(),path:data.visible[selected].key});return;}
 const pasteTarget=id.startsWith('paste-into:')?id.slice(11):null;
 if(pasteTarget)id='paste';
 if(!available(id))return;
 if(id==='partialPrompt')return runPromptMenuAction(id);
 if(generationCommands.includes(id))return generationTools.run(id);
 if(['resize','convert','timestamps'].includes(id))return batchDialog(id);
 if(id==='annotate')return await annotateImages(batchContext().rows);
 if(id==='addBasket')return await addBasket(batchContext().rows);
 if(id==='basket'||id==='library')return await openLibrary(id);
 if(id==='histogram'||id==='navigator')return toggleInspector(id);
 if(id==='nextImage'||id==='previousImage')return step(id==='nextImage'?1:-1);
 if(id==='firstImage'||id==='lastImage'){
   const index=id==='firstImage'?0:data.files.length-1;
   if(index!==selected)choose(index,{reveal:true,viewStep:Math.sign(index-selected)});
   return;
 }
 if(entrySelection&&['explore','filename','rename','openAssociated'].includes(id)){
   const f=entrySelection;
   if(id==='rename'){await editEntryName(f);return;}
   if(id==='filename')return await copyText(f.name);
   if(id==='explore'&&f.directory)return await api.exploreDir(f.path);
   return await api.entryAction(data.sourceId,f.path,id);
 }
 const rows=commandRows(),indices=data?selectedIds():[],src=data?.sourceId;
 if(id.startsWith('dest:'))return await api.sendFiles(src,indices,id.slice(5));
 if(/^rating[0-5]$/.test(id)||id.startsWith('color:')){for(const r of rows)await editReview(r,id.startsWith('rating')?'rating':'color',id.startsWith('rating')?Number(id.slice(-1)):id.slice(6));return;}
 if(id==='check'){const target=!rows.every(r=>reviewOf(r).checked);for(const r of rows)if(reviewOf(r).checked!==target)await editReview(r,'checked');return;}
 switch(id){
 case 'viewImage':enterView();break;
 case 'batch':await openRename();break;
 case 'copyGeneration':case 'copyPrompt':case 'copySeed':case 'promptView':return runPromptMenuAction(id);
 case 'open':{const file=await api.openFilePicker();if(file){await openPath(file);if(data?.focus&&selected>=0)enterView();}break;}
 case 'newFolder':await editEntryName(null);break;
 case 'folder':$('pick').click();break;
 case 'settings':stopSlides();$('options').click();break;
 case 'configureEditor':stopSlides();$('options').click();$('chooseExternalEditor').focus();break;
 case 'permanent':case 'delete':await deleteSelection(id==='permanent');break;
 case 'cut':case 'copyFiles':await api.cutFiles(src,indices,id==='copyFiles');break;
 case 'paste':{
  const dir=data.dir,result=await api.transferFiles(src,[],'paste',null,pasteTarget);
  await reflectMoves(result);
  if(comparePath(dir,data?.dir)){
   await refreshFolder();
   const first=result?.moves?.[0]?.to??result?.saved?.[0];
   if(first){const at=data.visible.findIndex(r=>r.key===reviewKey(first));if(at>=0)choose(at,{reveal:true});}
  }
  if(result?.error)throw Error(result.error);
  break;
 }
 case 'all':case 'imagesOnly':case 'invert':selectGroup(id);break;
 case 'explore':if(selected>=0)await api.reveal(src,data.visible[selected].index);else await api.exploreDir(data.dir);break;
 case 'zip':case 'zipFolder':await archiveDialog(id==='zipFolder'?data.dir:null,src,indices);break;
 case 'copy':case 'move':await transferSelection(id);break;
 case 'rename':beginFileRename();break;
 case 'filename':await copyText(data.files[selected].split(/[\\/]/).pop());break;
 case 'editor':{
   const image=rows[0].index;
   if(externalEditor){
     try{await api.externalEdit(src,image);break;}
     catch(e){if(e.message!=='Choose an external editor in Settings')throw e;}
   }
   if(await chooseExternalEditor())await api.externalEdit(src,image);
   break;
 }
 case 'print':await api.printImage(src,data.visible[selected].index);break;
 case 'compare':openCompare();break;
 case 'film':put('filmEnabled',!saved('filmEnabled',false));drawFilmstrip();break;
 case 'slides':if(sliding){stopSlides();break;}if(!viewing)enterView();sliding=true;if($('large').dataset.ready===activeImage)slideReady($('large'));break;
 case 'help':await api.external(helpURL);break;
 case 'about':await openAbout();break;
 default:zoomImage(id);
 }
 }catch(e){failure(e);}
}
$('stage').addEventListener('contextmenu',e=>{e.preventDefault();if(viewing&&selected>=0)void selectionMenu(e);});
async function selectionMenu(event,folder=null){
 const item=id=>({id,label:actionLabel(id)+(bindings[id]?'    '+bindings[id]:''),icon:contextIcon(id),enabled:available(id)});
 const group=(en,ja,icon,ids)=>({label:loc(en,ja),icon,children:ids.map(item)});
 const sep={separator:true};
 const items=[item('viewImage'),item('compare'),item('explore'),sep,item('copyGeneration'),item('copyPrompt'),item('copySeed'),item('promptView'),group('Prompts','生成情報','prompt',generationCommands),sep,group('Select','選択','select',['all','imagesOnly','invert']),item('favorite'),{label:loc('Ratings and labels','評価とラベル'),icon:'tag',children:[item('check'),group('Rating','星評価','favorite',Object.keys(defaultBindings).filter(id=>id.startsWith('rating'))),group('Color label','色ラベル','color',['color:',...Object.keys(labelNames).map(k=>'color:'+k)])]},sep,
 item('cut'),item('copyFiles'),folder?{id:'paste-into:'+folder,label:loc('Paste into this folder','このフォルダーに貼り付け'),icon:'paste'}:item('paste'),item('delete'),item('rename'),sep,
 item('copy'),item('move'),item('zip'),sep,group('Batch','一括処理','image',['resize','convert','timestamps','batch']),item('annotate'),item('addBasket'),item('editor'),item('print'),item('filename')];
 if(available('openAssociated'))items.splice(0,2,item('openAssociated'));
 const targets=available('send')?await api.sendTargets().catch(()=>[]):[];if(targets.length)items.splice(items.findIndex(entry=>entry.id==='print'),0,{label:actionLabel('send'),icon:'send',children:targets.map(t=>({id:'dest:'+t,label:t,icon:'send'}))});
 await api.commandsMenu(items,event.clientX,event.clientY);
}
const menuGroups={
 file:['open','folder','newFolder','explore',null,'zip','zipFolder',null,'print','send'],
 edit:['cut','copyFiles','paste',null,'rename','delete','permanent','filename','copy','move',null,'all','imagesOnly','invert',null,'check','rating','color'],
 view:['nextImage','previousImage','firstImage','lastImage',null,'compare','zoom','film','slides',null,'histogram','navigator'],
 prompts:['copyGeneration','copyPrompt','copySeed',null,...generationCommands],
 batch:['resize','convert','timestamps','batch'],
 tools:['annotate','library','addBasket','basket',null,'externalEditors',null,'settings'],
 help:['help','about']
};
async function popupActions(group,x,y,side=null){
 try{
 const entry=(id,label)=>({id:side&&itemActions.includes(id)?'side:'+JSON.stringify([side,id]):id,label:(label||actionLabel(id))+(bindings[id]?'    '+bindings[id]:''),enabled:side&&itemActions.includes(id)?true:available(id)});
 const targets=async()=>(await api.sendTargets()).map(t=>entry('dest:'+t,t));
 if(group==='send'){const list=await targets();if(list.length)await api.commandsMenu(list,x,y);return;}
 const items=[];
 for(const id of menuGroups[group]){
  if(id===null){items.push({separator:true});continue;}
  let children;
  if(id==='send'&&available(id))children=await targets();
  if(id==='zoom')children=['in','out','fit','actual','width','height'].map(k=>entry(k));
  if(id==='rating')children=Array.from({length:6},(_,n)=>entry('rating'+n,n?'★ '+n:loc('Clear','解除')));
  if(id==='color')children=['',...Object.keys(labelNames)].map(k=>entry('color:'+k,labelNames[k]||loc('Clear','解除')));
  if(id==='externalEditors'){
   items.push({label:loc('External Editors','外部エディター'),children:['editor','configureEditor'].map(k=>entry(k))});continue;
  }
  if(id==='histogram'||id==='navigator'){items.push(entry(id,(inspectorEnabled(id)?'✓  ':'')+actionLabel(id)));continue;}
  items.push(children?.length?{label:actionLabel(id),children}:entry(id));
 }
 await api.commandsMenu(items,x,y);
 }catch(e){failure(e);}
}
async function openAbout(){
 const {appVersion}=await api.systemOptions();
 const dialog=document.createElement('dialog');
 dialog.id='aboutDialog';
 dialog.setAttribute('aria-labelledby','aboutTitle');
 const mascot=new Image();
 mascot.src='about-character.gif';mascot.alt='';
 const title=document.createElement('h2'),version=document.createElement('p'),description=document.createElement('p');
 title.id='aboutTitle';title.textContent='EZ Prompt Browser Rust';
 version.textContent='v'+appVersion;version.className='aboutVersion';
 description.textContent=loc('Browse local images and read ComfyUI and A1111 generation metadata.','ローカル画像を閲覧し、ComfyUIとA1111の生成情報を確認できます。');
 const links=document.createElement('div');links.className='aboutActions';
 const close=button(loc('Close','閉じる'),()=>dialog.close());close.autofocus=true;
 links.append(button(actionLabel('help'),()=>api.external(helpURL).catch(failure)),close);
 dialog.append(mascot,title,version,description,links);
 dialog.onclose=()=>dialog.remove();document.body.append(dialog);dialog.showModal();
}
function archiveDialog(dir,src,indices,sidebarPath=null){
 const d=document.createElement('dialog');document.body.append(d);
 const title=document.createElement('h2');title.textContent=actionLabel('zip');d.append(title);
 const field=(name,values,key,def)=>{const l=document.createElement('label'),s=document.createElement('select');l.textContent=name+' ';for(const [v,t] of values)s.add(new Option(t,v));s.value=saved(key,def);l.append(s);d.append(l);return s;};
 const level=field(loc('Compression level','圧縮レベル'),[['0',loc('Store','無圧縮')],['1',loc('Fastest','最速')],['3',loc('Fast','高速')],['5',loc('Normal','標準')],['7',loc('Maximum','最大')],['9',loc('Ultra','超圧縮')]],'zipLevel','5');
 const method=field(loc('Method','圧縮方式'),[['Deflate','Deflate'],['BZip2','BZip2'],['LZMA','LZMA']],'zipMethod','Deflate');
 const sync=()=>method.disabled=level.value==='0';level.onchange=sync;sync();
 const status=document.createElement('p'),go=button(loc('Choose destination…','保存先を選ぶ…'),async()=>{go.disabled=true;try{put('zipLevel',level.value);put('zipMethod',method.value);status.textContent=loc('Creating archive…','ZIP を作成中…');const file=sidebarPath?await api.shellItem(sidebarPath,'zip',{level:level.value,method:method.value}):await api.zipSelection(src,indices,dir,level.value,method.value);if(file)msg(file);d.close();}catch(e){status.textContent=e.message;}finally{go.disabled=false;}});
 d.append(status,go,button(loc('Close','閉じる'),()=>d.close()));d.onclose=()=>d.remove();d.showModal();
}
function beginFileRename(){
 if(selected<0||!data||data.archive)return;
 const row=data.visible[selected],source=data.sourceId,dir=data.dir;
 if(!viewing)reveal(selected);
 const host=viewing?$('filename'):tiles.get(selected)?.querySelector('.caption');
 if(!host||host.querySelector('input'))return;
 const name=row.name.split(/[\\/]/).pop(),input=document.createElement('input');
 input.type='text';input.value=name;input.setAttribute('aria-label',actionLabel('rename'));host.replaceChildren(input);input.focus();
 input.setSelectionRange(0,name.lastIndexOf('.')>0?name.lastIndexOf('.'):name.length);
 let finished=false;
 async function finish(save){
  if(finished)return;finished=true;const next=input.value;
  host.textContent=row.name;
  if(!save||next===name||data?.sourceId!==source)return;
  try{
    const plan=await api.previewRename(source,[row.index],{mode:'single',filename:next,start:1});
    if(plan.rows[0].error)throw Error(plan.rows[0].error);
    const result=await api.applyRename(plan.token);await reflectMoves(result);
    if(data?.sourceId===source){const wasView=viewing;if(wasView)exitView();
      await openPath(dir,{refresh:true,restore:{...snapshot(),name:plan.rows[0].newName}});if(wasView&&selected>=0)enterView();}
    if(result.error)throw Error(result.error);
  }catch(e){failure(e);}
 }
 input.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();void finish(e.key==='Enter');$('listing').focus();}};
 input.onclick=input.ondblclick=e=>e.stopPropagation();input.onblur=()=>void finish(true);
}
let captionTimer,captionWasSelected=false;
$('listing').addEventListener('pointerdown',e=>{clearTimeout(captionTimer);captionWasSelected=selected>=0&&e.target.closest('.caption')?.parentElement.dataset.index===String(selected);});
$('listing').addEventListener('click',e=>{if(captionWasSelected&&e.detail===1&&!e.ctrlKey&&!e.shiftKey&&e.target.matches('.caption')){const key=data.visible[selected]?.key;captionTimer=setTimeout(()=>{if(!viewing&&data?.visible[selected]?.key===key)beginFileRename();},550);}});
$('filename').onclick=e=>{if(e.target===$('filename')&&!data?.archive)beginFileRename();};
// Start the Windows drag from a pointer gesture. WebView2's built-in drag
// handler does not consistently emit HTML dragstart when a native target is installed.
let itemDrag=null;
$('listing').addEventListener('pointerdown',e=>{
 if(e.button!==0||data?.archive||e.target.closest('input,.reviewControls'))return;
 const tile=e.target.closest('.tile,.fileEntry');
 if(tile)itemDrag={tile,id:e.pointerId,x:e.clientX,y:e.clientY,source:data.sourceId};
});
window.addEventListener('pointermove',e=>{
 const candidate=itemDrag;
 if(!candidate||candidate.id!==e.pointerId)return;
 if(!(e.buttons&1)||!candidate.tile.isConnected||candidate.source!==data?.sourceId){itemDrag=null;return;}
 if(Math.hypot(e.clientX-candidate.x,e.clientY-candidate.y)<6)return;
 itemDrag=null;clearTimeout(captionTimer);
 const tile=candidate.tile;
 if(tile.entry){if(!isPicked(tile.entry.path))pickItem(tile.entry.path);}
 else{const i=Number(tile.dataset.index);if(!batchHas(i))pickItem(i);}
 void api.dragFiles(candidate.source,selectedIds()).catch(failure);
});
for(const event of ['pointerup','pointercancel'])window.addEventListener(event,()=>{itemDrag=null;});
$('listing').addEventListener('dragstart',e=>{
 if(e.target.closest('.tile,.fileEntry'))e.preventDefault();
});
let entrySelection=null,folderCount=0;
function editEntryName(entry){
 const id=data.sourceId,d=document.createElement('dialog'),title=document.createElement('label'),input=document.createElement('input'),error=document.createElement('p');
 title.textContent=actionLabel(entry?'rename':'newFolder');input.value=entry?.name||'';title.append(input);const save=button(loc('Save','保存'),async()=>{try{if(entry)await api.entryAction(id,entry.path,'rename',input.value);else await api.newFolder(id,input.value);
 d.close();await refreshFolder();const el=Array.from($('folderEntries').children).find(b=>b.title.split(/[\\/]/).pop()===input.value);if(el){el.click();el.focus();}}catch(e){error.textContent=e.message;}});
 d.append(title,error,save,button(loc('Cancel','キャンセル'),()=>d.close()));input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click();}};document.body.append(d);d.onclose=()=>d.remove();d.showModal();input.select();
}
function clearEntrySelection(){entrySelection=null;$('folderEntries').querySelector('[aria-selected=true]')?.setAttribute('aria-selected','false');}
function addFavorite(file){extras=saved('favorites',[]);put('hiddenFavorites',saved('hiddenFavorites',[]).filter(k=>k!==reviewKey(file.path)));if(![...extras,...imported].some(f=>comparePath(f.path,file.path)))extras.push({name:file.name,path:file.path});put('favorites',extras);sideTab='fav';void renderSide();}
const coverQueue=new Set();
let loadingCovers=false;
const coverObserver=new IntersectionObserver(entries=>{
 for(const {target,isIntersecting} of entries){if(isIntersecting)coverQueue.add(target);else coverQueue.delete(target);}
 void loadCovers();
},{root:$('listing')});
async function loadCovers(){
 if(loadingCovers)return;
 loadingCovers=true;
 try{
  // Each worker owns one folder at a time, preserving the order of its four samples.
  const lanes=Math.min(coverQueue.size,3);
  await Promise.all(Array.from({length:lanes},loadCoverLane));
 }finally{
  loadingCovers=false;
  if(coverQueue.size)void loadCovers();
 }
}
async function loadCoverLane(){
 let worker,missId;
 try{
  for(const tile of coverQueue){
   coverQueue.delete(tile);
   if(!tile.isConnected||!data||viewing)continue;
   coverObserver.unobserve(tile);
   const samples=await api.folderCovers(data.sourceId,tile.dataset.path).catch(()=>[]);
   for(const sample of samples){
    if(!tile.isConnected)break;
    worker??=new Worker('thumb.js');
    const result=await new Promise(resolve=>{worker.onmessage=e=>resolve(e.data);worker.onerror=()=>resolve({error:true});worker.postMessage(sample);});
    if(!result.blob||!tile.isConnected)continue;
    if(result.hit===false)missId=data.id;
    const img=new Image();img.alt='';img.draggable=false;const url=URL.createObjectURL(result.blob);
    img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;tile.querySelector('.folderFace').append(img);
   }
  }
  // Reuse a finished cover worker only while this listing has uncached visible images.
  while(worker&&missId&&data?.id===missId&&imageMissId===missId&&!viewing&&!coverQueue.size){
   const worked=await new Promise(resolve=>{
    const slot={worker,busy:false,done:()=>resolve(true)};
    pump(slot);
    if(!slot.busy)resolve(false);
   });
   if(!worked)break;
  }
 }finally{worker?.terminate();}
}
function isBrowserArchive(name){return /\.(zip|rar)$/i.test(name);}
function drawFolderEntries(){
 coverObserver.disconnect();coverQueue.clear();lastLayout=null;folderCount=0;
 const root=$('folderEntries');root.replaceChildren();entrySelection=null;
 data.otherCount=0;data.otherBytes=0;
 if(data.archive)return;
 const c=criteria(),words=c.search.toLowerCase().trim().split(/\s+/).filter(Boolean);
 const showOtherFiles=saved('showOtherFiles',false);
 const dirs=data.dirs||[],files=(data.other||[]).filter(entry=>showOtherFiles||isBrowserArchive(entry.name));
 const sorted=(arr)=>arr.slice().sort((a,b)=>collator.compare(a.name,b.name));
 for(const entry of [...sorted(dirs).map(r=>({...r,directory:true})),...sorted(files)]){
  if(!words.every(w=>entry.name.toLowerCase().includes(w))||(!entry.directory&&(c.format||c.marked||c.stars||c.label)))continue;
  const b=document.createElement('button');b.type='button';b.className='fileEntry';b.title=entry.path;b.dataset.path=entry.path;b.draggable=true;
  const icon=document.createElement('span');icon.className=entry.directory?'folderFace':'fileFace';
  if(!entry.directory){
   data.otherCount++;data.otherBytes+=entry.bytes||0;
   const dot=entry.name.lastIndexOf('.');
   const ext=dot>0?entry.name.slice(dot+1).toLowerCase():'';
   const key=Array.from(new TextEncoder().encode(ext),byte=>byte.toString(16).padStart(2,'0')).join('');
   const image=document.createElement('img');
   image.alt='';image.loading='lazy';image.draggable=false;
   icon.setAttribute('aria-hidden','true');
   image.onerror=()=>{icon.textContent='▤';};
   icon.append(image);
   image.src='file-icon/'+(key||'default');
  }
  const label=document.createElement('span');label.textContent=entry.name;b.append(icon,label);
  b.entry=entry;const select=e=>pickItem(entry.path,e);
  const open=()=>entry.directory||isBrowserArchive(entry.name)?openPath(entry.path):api.entryAction(data.sourceId,entry.path,'openAssociated').catch(failure);
  b.onclick=select;b.ondblclick=open;b.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();void open();}};
  b.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();if(!isPicked(entry.path))select();void selectionMenu(e,entry.directory?entry.path:null);};
  root.append(b);if(entry.directory)folderCount++;if(entry.directory&&saved('folderThumbnails',true))coverObserver.observe(b);
 }
}
function eventBinding(e){
 const keypad={NumpadAdd:'Num +',NumpadSubtract:'Num -',NumpadDivide:'Num /',NumpadMultiply:'Num *'}[e.code];
 return [e.ctrlKey?'Ctrl':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',keypad||(e.key.length===1?e.key.toUpperCase():e.key)].filter(Boolean).join('+');
}
async function setupCommands(){
 installMarquee();
 $('filmToggle').textContent=loc('Filmstrip','フィルムストリップ');$('filmToggle').onclick=()=>runCommand('film');
 const prefs=await api.systemOptions(),bar=$('menuBar');
 for(const [id,ja] of Object.entries({file:'ファイル',edit:'編集',view:'表示',prompts:'生成情報',batch:'一括処理',tools:'ツール',help:'ヘルプ'})){
  const b=button(loc(id[0].toUpperCase()+id.slice(1),ja),()=>{const box=b.getBoundingClientRect();void popupActions(id,box.left,box.bottom,document.activeElement.closest('.sideLink')?.dataset.path);});b.onmousedown=e=>e.preventDefault();bar.append(b);
 }
 const basket=button('',()=>runCommand('basket'),actionLabel('basket'));
 basket.id='basketButton';bar.append(basket);updateBasketCount();
 api.onMenuChoice(runCommand);
 document.addEventListener('keydown',e=>{
  if(e.isComposing||e.metaKey||document.querySelector('dialog[open]')||e.target.closest('input,textarea,select,[contenteditable=true]'))return;
  const key=eventBinding(e),id=Object.keys(bindings).find(k=>bindings[k]===key);if(!id)return;
  const imageNavigation=Object.hasOwn(viewImageBindings,id);
  const viewShortcut=imageNavigation||Object.hasOwn(viewZoomBindings,id);
  if(viewShortcut&&(!available(id)||e.target.closest('#properties')))return;
  e.preventDefault();e.stopImmediatePropagation();if(!e.repeat||imageNavigation){
   const side=e.target.closest('.sideLink[data-path]');
   if(side&&itemActions.includes(id))void sidebarCommand(side.dataset.path,id).catch(failure);
   else void runCommand(id);
  }
 },true);
 function section(en,ja){const f=document.createElement('fieldset'),h=document.createElement('legend');h.textContent=loc(en,ja);f.append(h);$('commandPrefs').append(f);return f;}
 function field(f,label,input){const l=document.createElement('label');if(input.type==='checkbox')l.append(input,document.createTextNode(' '+label));else l.append(document.createTextNode(label+' '),input);f.append(l);return input;}
 function select(f,label,choices,value,change){const s=document.createElement('select');for(const [v,t] of choices)s.add(new Option(t,v));s.value=value;s.onchange=()=>Promise.resolve(change(s.value)).catch(failure);return field(f,label,s);}
 function check(f,label,value,change){const i=document.createElement('input');i.type='checkbox';i.checked=value;i.onchange=()=>Promise.resolve(change(i.checked)).catch(failure);return field(f,label,i);}
 const files=section('File operations','ファイル操作');
 check(files,loc('Use the Recycle Bin when deleting','削除時にごみ箱を使う'),prefs.deleteMode!=='permanent',v=>api.setSystemOption('deleteMode',v?'trash':'permanent'));
 check(files,loc('Confirm before deleting files','ファイルを削除する前に確認する'),prefs.confirmFileDelete!==false,v=>api.setSystemOption('confirmFileDelete',v));
 check(files,loc('Confirm before deleting folders','フォルダーを削除する前に確認する'),prefs.confirmFolderDelete!==false,v=>api.setSystemOption('confirmFolderDelete',v));
 select(files,loc('When the destination has the same file name','コピー・移動先に同名ファイルがあるとき'),[
   ['rename',loc('Keep both (rename)','別名で保存')],['ask',loc('Ask every time','毎回確認')],
   ['overwrite',loc('Overwrite','上書き')],['skip',loc('Skip','スキップ')]
 ],prefs.fileConflict||'rename',v=>api.setSystemOption('fileConflict',v));
 const deleteHint=document.createElement('small');deleteHint.textContent=loc('On network shares, permanent deletion always requires confirmation.','ネットワーク共有では、完全削除の前に必ず確認します。');files.append(deleteHint);
 externalEditor=prefs.editor||'';
 const pickEditor=button(loc('Choose external editor…','外部エディターを指定…'),()=>chooseExternalEditor().catch(failure));
 pickEditor.id='chooseExternalEditor';
 const editor=document.createElement('output');editor.id='externalEditor';files.append(pickEditor,editor);showExternalEditor();
 check($('resident').closest('fieldset'),loc('Start in notification area when resident mode is enabled','常駐が有効なときは通知領域で起動'),!!prefs.trayStart,v=>api.setSystemOption('trayStart',v));
 check($('resume').closest('fieldset'),loc('Show thumbnails on folders','フォルダーにサムネイルを表示'),saved('folderThumbnails',true),v=>{put('folderThumbnails',v);if(data){drawFolderEntries();draw();}});
 const managePrefs=$('resume').closest('fieldset');
 const showOtherFiles=check(managePrefs,loc('Show non-image files','画像以外のファイルを表示'),saved('showOtherFiles',false),v=>{
  put('showOtherFiles',v);
  if(viewing)drawFolderEntries();else applyList();
 });
 managePrefs.querySelector('legend').after(showOtherFiles.closest('label'));
 const plugins=section('Archive plug-ins (7-Zip)','書庫プラグイン（7-Zip）');
 for(const k of ['zip','rar'])check(plugins,k.toUpperCase(),prefs[k]!==false,v=>api.setSystemOption(k,v));
 const show=section('Slideshow','スライドショー');
 const sec=document.createElement('input');sec.type='number';sec.min='.5';sec.step='.5';sec.value=saved('slideSeconds',3);sec.onchange=()=>{if(sec.checkValidity()&&sec.value)put('slideSeconds',Number(sec.value));};field(show,loc('Interval (seconds)','間隔（秒）'),sec);
 select(show,loc('Transition','切り替え効果'),[['cut',loc('None','なし')],['fade',loc('Fade','フェード')],['slide',loc('Slide','スライド')],['auto',loc('Random','自動')]],saved('slideEffect','fade'),v=>put('slideEffect',v));
 check(show,loc('Repeat','繰り返す'),saved('slideLoop',false),v=>put('slideLoop',v));
 const appearance=section('Appearance','外観');
 const viewPrefs=$('defaultZoom').closest('fieldset');
 const applyTheme=v=>{document.body.dataset.theme=v;put('theme',v);};applyTheme(saved('theme','original'));
 select(appearance,loc('Theme','テーマ'),[['graphite',loc('Graphite gray','グラファイトグレー')],['original','Original'],['charcoal','Charcoal'],['slate','Slate']],saved('theme','original'),applyTheme);
 const previewControl=check(appearance,loc('Preview selected image in Manage','Manage のプロパティに画像を表示'),saved('browsePreviewEnabled',false),v=>{put('browsePreviewEnabled',v);showBrowsePreview();});
 const keys=section('Keyboard shortcuts','ショートカットキー'),actions=document.createElement('select'),key=document.createElement('input');
 for(const id of Object.keys(defaultBindings))actions.add(new Option(id.startsWith('rating')?actionLabel('rating')+' '+id.slice(-1):actionLabel(id),id));
 key.readOnly=true;key.value=bindings[actions.value];actions.onchange=()=>key.value=bindings[actions.value];
 key.onkeydown=e=>{if(['Tab','Escape','Control','Shift','Alt','Meta'].includes(e.key))return;e.preventDefault();e.stopPropagation();const value=eventBinding(e);
 if(Object.entries(bindings).some(([id,v])=>id!==actions.value&&v===value)||['Enter','F11','F5','Ctrl+F','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Backspace',' '].includes(value)){keyStatus.textContent=loc('This shortcut is already assigned.','このキーは使用中です。');return;}keyStatus.textContent='';
 bindings[actions.value]=value;put('commandKeys',bindings);key.value=value;};keys.append(actions,key);
 const keyStatus=document.createElement('small');keys.append(keyStatus);
 keys.append(button(loc('Reset selected shortcut','選択中のキーを戻す'),()=>{const id=actions.value,defaultKey=defaultBindings[id];for(const other of Object.keys(bindings))if(other!==id&&bindings[other]===defaultKey)bindings[other]=bindings[id];bindings[id]=defaultKey;put('commandKeys',bindings);actions.onchange();keyStatus.textContent='';}));
 keys.append(button(loc('Reset shortcuts','キー設定を戻す'),()=>{Object.assign(bindings,defaultBindings);put('commandKeys',bindings);actions.onchange();keyStatus.textContent='';}));
 const container=$('commandPrefs');
 const sectionOf=id=>$(id).closest('fieldset');
 managePrefs.append($('treeFirst').closest('label'));
 const tabHelp=document.createElement('small');
 tabHelp.textContent=loc('Drag tabs or favorites to reorder them. Right-click a favorite to rename or remove it.','タブやお気に入りはドラッグで並べ替えられます。お気に入りの名前変更と解除は右クリックから行えます。');
 managePrefs.append(tabHelp);
 const languagePrefs=sectionOf('uiLanguage');
 languagePrefs.querySelector('legend').remove();
 for(const id of ['defaultZoom','resizeMode','resetZoom','clickZoom','panSpeed','showZoomPixels'])viewPrefs.append($(id).closest('label'));
 const defaultBackground='#101214';
 const bg=document.createElement('input');bg.type='color';bg.value=saved('viewBackground',defaultBackground);
 let backgroundPath=prefs.viewBackgroundPath||'',backgroundRevision=0;
 const backgroundMode=select(viewPrefs,loc('Background','背景'),[
   ['default',loc('Default color','既定の色')],
   ['custom',loc('Custom color','指定した色')],
   ['tile',loc('Tiled image','画像をタイル表示')]
 ],saved('viewBackgroundMode',bg.value===defaultBackground?'default':'custom'),mode=>{
   put('viewBackgroundMode',mode);applyViewBackground();
 });
 backgroundMode.id='viewBackgroundMode';
 field(viewPrefs,loc('Background color','背景色'),bg);
 bg.id='viewBackgroundColor';
 bg.oninput=()=>{put('viewBackground',bg.value);applyViewBackground();};
 const resetBackground=button(loc('Reset background color','既定の背景色に戻す'),()=>{
   bg.value=defaultBackground;put('viewBackground',bg.value);
   backgroundMode.value='default';backgroundMode.onchange();
 });
 const browseBackground=button(loc('Choose background image…','背景画像を選ぶ…'),async()=>{
   try{
     const selected=await api.pickViewBackground();
     if(selected){backgroundPath=selected;backgroundRevision++;applyViewBackground();}
   }catch(e){failure(e);}
 });
 browseBackground.id='browseViewBackground';
 const backgroundName=document.createElement('output');
 backgroundName.id='viewBackgroundName';
 viewPrefs.append(resetBackground,browseBackground,backgroundName);
 function applyViewBackground(){
   const stage=$('stage'),custom=backgroundMode.value==='custom',tile=backgroundMode.value==='tile';
   stage.style.backgroundColor=custom?bg.value:defaultBackground;
   stage.style.backgroundImage=tile&&backgroundPath?'url("/view-background?'+backgroundRevision+'")':'none';
   stage.style.backgroundRepeat=tile?'repeat':'no-repeat';
   bg.closest('label').hidden=!custom;resetBackground.hidden=!custom;
   browseBackground.hidden=backgroundName.hidden=!tile;
   backgroundName.textContent=backgroundPath.split(/[\\/]/).pop();
 }
 applyViewBackground();
 const viewBehavior=section('View controls','Viewの動作');
 check(viewBehavior,loc('Always on top','常に最前面に表示'),!!prefs.alwaysOnTop,v=>api.setSystemOption('alwaysOnTop',v));
 for(const id of ['openViewFullscreen','hideCursor','wrapImages','instant','prefetch','retain'])viewBehavior.append($(id).closest('label'));
 const details=section('Properties and navigation','プロパティとナビゲーター');
 const status=section('Status bar','ステータスバー');
 details.append(previewControl.closest('label'));
 setupInspector(details,status);
 const editors=section('External editor','外部エディター');editors.append(pickEditor,editor);
 organizePreferences(container,[
   [loc('General','一般'),languagePrefs,appearance,sectionOf('resident'),sectionOf('rendererMode')],
   [loc('Manage & search','一覧・検索'),managePrefs,sectionOf('minKB')],
   [loc('History','履歴管理'),...historyDesk.settings(section)],
   [loc('Viewer','ビューアー'),viewPrefs,viewBehavior,show],
   [loc('Properties','プロパティ'),details,sectionOf('autoLookup')],
   [loc('Status bar','ステータスバー'),status],
   [loc('File formats','対応形式'),sectionOf('standardFormats'),plugins],
   [loc('File operations','ファイル操作'),files,editors],
   [loc('Shortcuts','キー設定'),keys,sectionOf('shellSpace')],
   [loc('Catalog & cache','カタログ・キャッシュ'),sectionOf('catalogDir'),sectionOf('cacheLimit'),historyDesk.caches(section)]
 ]);
}
function showExternalEditor(){
 $('externalEditor').textContent=externalEditor||loc('No external editor configured','外部エディター未設定');
}
async function chooseExternalEditor(){
 const chosen=await api.pickEditor();
 if(chosen){externalEditor=chosen;showExternalEditor();}
 return chosen;
}
