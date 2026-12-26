'use strict';
function hasReview(r){return r.checked||r.rating||r.color||r.categories?.length||r.tags?.length||r.note||r.basket}
const splitTags=s=>[...new Set(s.split(/[,、\n]/).map(t=>t.trim()).filter(Boolean))];
const categoryNames=()=>saved('categoryNames',[]);
const isUnder=(name,root)=>name===root||name.startsWith(root+'/');
const imageKey=row=>reviewKey(row.path||row.key);
const displayPath=row=>row.originalPath||row.path;
async function allReviews(){
  const db=await selectionDB;
  return new Promise((resolve,reject)=>{
    const req=db.transaction('files').objectStore('files').getAll();
    req.onsuccess=()=>resolve(req.result.filter(r=>r.folder));
    req.onerror=()=>reject(req.error);
  });
}
// Merge within the same IndexedDB transaction as the read, preserving ratings and checkmarks.
async function changeReviews(rows,edit){
  const db=await selectionDB,updates=new Map();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('files','readwrite'),store=tx.objectStore('files');
    for(const row of rows){
      const path=imageKey(row),get=store.get(path);
      get.onsuccess=()=>{
        const r={...emptyReview,...get.result,path,folder:folderKey(path)};
        if(!r.originalPath)r.originalPath=displayPath(row);
        edit(r,row);updates.set(path,r);
        if(hasReview(r))store.put(r);else store.delete(path);
      };
    }
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });
  if(data){
    for(const [path,r] of updates)data.reviews.set(path,r);
    paintInspector();
  }
}
function showNotes(r){
  const text=[r?.categories?.join(' · '),r?.tags?.map(t=>'#'+t).join(' '),r?.note].filter(Boolean).join('\n');
  const node=$('imageNotes');node.hidden=!text;node.textContent=text;node.title=text;
}
const annotationButton=button(loc('Tags & notes','分類・メモ'),()=>runCommand('annotate'),actionLabel('annotate'));
$('reviewInspector').append(annotationButton);
$('reviewInspector').after(Object.assign(document.createElement('div'),{id:'imageNotes',hidden:true}));
async function updateBasketCount(records){
  const n=records?records.filter(r=>r.basket).length:saved('basketCount',0);
  if(records)put('basketCount',n);
  if($('basketButton'))$('basketButton').textContent=loc('Basket','バスケット')+' ('+n+')';
}
async function addBasket(rows){
  await changeReviews(rows,r=>r.basket=true);
  await updateBasketCount(await allReviews());
  msg(loc('Image Basket','バスケット')+'  '+saved('basketCount',0));
}
function collectCategories(records){
  const names=new Set(categoryNames());
  for(const r of records)for(const name of r.categories||[])names.add(name);
  for(const name of [...names]){
    const path=name.split('/');while(path.length>1){path.pop();names.add(path.join('/'))}
  }
  return [...names].sort(collator.compare);
}
async function annotateImages(rows,onSave){
  if(!rows.length)return;
  const all=await allReviews(),first=all.find(r=>r.path===imageKey(rows[0]))||{},many=rows.length>1;
  const {d,body,bottom,status}=workDialog('annotationDialog',actionLabel('annotate')+' ('+rows.length+')');
  const cats=workField(body,loc('Categories','カテゴリー'),'editCategories','text',many?'':first.categories?.join(', ')||'');
  cats.placeholder=loc('Comma-separated, e.g. Models/SDXL, Favorites','例　モデル別/SDXL, 採用画像');
  const choices=workRow(body);choices.classList.add('categoryChoices');
  for(const name of collectCategories(all))workAction(choices,name,()=>{
    const set=new Set(splitTags(cats.value));if(set.has(name))set.delete(name);else set.add(name);
    cats.value=[...set].join(', ');
  });
  const tags=workField(body,loc('Tags','タグ'),'editTags','text',many?'':first.tags?.join(', ')||'');
  tags.placeholder=loc('Separate tags with commas','カンマ区切りで複数登録');
  const note=workField(body,loc('Notes','メモ'),'editNote','textarea',many?'':first.note||'');
  const mode=many?workSelect(body,loc('Multiple images','複数画像'),'editMode',[
    ['add',loc('Append to existing values','既存の分類・メモに追加')],['replace',loc('Replace all three fields','3項目すべてを置換')],['remove',loc('Remove specified categories and tags','指定のカテゴリー・タグを解除')]]):null;
  status.textContent=loc('Stored locally. Image files stay unchanged.','このPCに保存します。画像ファイルは変更しません。');
  const save=workAction(bottom,loc('Save','保存'),async()=>{
    save.disabled=true;
    try{
      const op=mode?.value||'replace';
      if(many&&op==='replace'&&!confirm(loc('Replace categories, tags and notes on all selected images?','選択した画像のカテゴリー・タグ・メモをすべて置換しますか？')))return;
      await changeReviews(rows,r=>{
        for(const [key,input] of [['categories',cats],['tags',tags]]){
          const vals=splitTags(input.value),existing=r[key]||[];
          r[key]=op==='replace'?vals:op==='remove'?existing.filter(t=>!vals.includes(t)):[...new Set([...existing,...vals])];
        }
        if(op==='replace')r.note=note.value;
        else if(op==='add'&&note.value)r.note=[r.note,note.value].filter(Boolean).join('\n');
      });
      d.close();await onSave?.();
    }catch(e){status.textContent=workError(e)}finally{save.disabled=false}
  },'saveAnnotations');
}
async function openLibrary(kind){
  const {d,body,bottom,status}=workDialog('libraryDialog',loc('Image library','画像の整理'));
  const line=workRow(body);
  const source=workSelect(line,'','libraryScope',[['basket',loc('Image Basket','イメージバスケット')],['library',loc('Categories, tags & notes','カテゴリー・タグ・メモ')]],kind);
  const category=workSelect(line,'','categoryFilter',[['',loc('All categories','全カテゴリー')]]);
  const query=workField(line,'','librarySearch','search','');query.placeholder=loc('Tag, note or filename','タグ・メモ・ファイル名');
  const management=workNode(body,'details');workNode(management,'summary',loc('Manage categories and export or import','カテゴリーの管理・書き出し・読み込み'));
  const controls=workRow(management),name=workField(controls,loc('Name','名前'),'categoryName','text','');
  const toolbar=workRow(body),grid=workNode(body,'div',null,'workGrid'),pager=workRow(body);
  const selectedPaths=new Set();
  let records=[],shown=[],page=0,ctx,stamp=0;
  const pageSize=12;
  const handle=fn=>async()=>{try{await fn()}catch(e){status.textContent=workError(e)}};
  const actions=[];
  function picked(){return shown.filter(r=>selectedPaths.has(r.path))}
  function update(){
    status.textContent=shown.length+loc(' images • selected ',' 枚　選択 ')+selectedPaths.size;
    for(const b of actions)b.disabled=!selectedPaths.size||!ctx;
  }
  async function load(){
    records=await allReviews();await updateBasketCount(records);
    const before=category.value;
    category.options.length=1;
    for(const c of collectCategories(records))category.add(new Option(c,c));
    if([...category.options].some(o=>o.value===before))category.value=before;
    await filter();
  }
  async function filter(){
    selectedPaths.clear();page=0;
    const words=query.value.toLowerCase().trim().split(/\s+/);
    shown=records.filter(r=>(source.value==='basket'?r.basket:r.categories?.length||r.tags?.length||r.note)
      &&(!category.value||r.categories?.some(c=>isUnder(c,category.value)))
      &&words.every(w=>[r.path,r.note,...r.tags||[],...r.categories||[]].join(' ').toLowerCase().includes(w)));
    await paint();
  }
  async function paint(){
    const serial=++stamp;ctx=null;update();grid.replaceChildren();pager.replaceChildren();
    const current=shown.slice(page*pageSize,(page+1)*pageSize);
    if(!current.length){workNode(grid,'p',loc('No images. Add some from the right-click menu.','画像がありません。画像の右クリックメニューから追加できます。'));return}
    const listing=await api.collection(current.map(displayPath));
    if(serial!==stamp||!d.open)return;
    ctx=listing;
    const byPath=new Map(ctx.rows.map(r=>[imageKey(r),r]));
    for(const r of current){
      const row=byPath.get(r.path),tile=workNode(grid,'label');
      const check=workNode(tile,'input');check.type='checkbox';check.checked=selectedPaths.has(r.path);
      check.onchange=()=>{if(check.checked)selectedPaths.add(r.path);else selectedPaths.delete(r.path);update()};
      if(row){
        const img=workNode(tile,'img');img.src='/image/'+ctx.id+'/'+row.index;img.loading='lazy';img.alt='';
        img.ondblclick=e=>{e.preventDefault();d.close();void openPath(row.path)};
      }else workNode(tile,'small',loc('Missing or disabled','未検出・形式無効'));
      workNode(tile,'span',displayPath(r).split('\\').pop());tile.title=[displayPath(r),...r.categories||[],...r.tags||[],r.note].filter(Boolean).join('\n');
    }
    workAction(pager,'‹',handle(async()=>{page--;await paint()})).disabled=!page;
    workNode(pager,'span',(page+1)+' / '+Math.ceil(shown.length/pageSize));
    workAction(pager,'›',handle(async()=>{page++;await paint()})).disabled=(page+1)*pageSize>=shown.length;
    update();
  }
  function action(id,title,fn){
    actions.push(workAction(toolbar,title,handle(async()=>{
      const items=picked();
      if(!items.length)return;
      if(id==='remove'||id==='assign'||id==='collect')return fn(items);
      const list=await api.collection(items.map(displayPath));
      if(list.missing.length){await paint();throw Error(loc('Some files are unavailable. Check the selection.','見つからない画像があります。選択を確認してください。'))}
      await fn(list);
      if(d.open&&!document.querySelector('dialog[open]:not(#libraryDialog)'))await paint();
      else if(d.open)document.querySelector('dialog[open]:not(#libraryDialog)')?.addEventListener('close',handle(paint),{once:true});
    }),id));
  }
  workAction(toolbar,loc('Select all','すべて選択'),handle(async()=>{for(const r of shown)selectedPaths.add(r.path);await paint()}),'libraryAll');
  workAction(toolbar,loc('Deselect','選択解除'),handle(async()=>{selectedPaths.clear();await paint()}));
  action('assign',loc('Edit tags','分類・メモ'),items=>annotateImages(items,load));
  action('collect',loc('Add to basket','バスケットに追加'),async items=>{await addBasket(items);await load()});
  action('remove',loc('Remove from basket','バスケットから外す'),async items=>{await changeReviews(items,r=>r.basket=false);await load()});
  for(const id of ['resize','convert','timestamps'])action('lib'+id,actionLabel(id),list=>batchDialog(id,list));
  for(const id of ['copy','move'])action('lib'+id,actionLabel(id),async list=>{if(await transferSelection(id,list))await load()});
  action('libzip','ZIP…',list=>archiveDialog(null,list.id,list.rows.map(r=>r.index)));
  action('libcompare',actionLabel('compare'),async list=>{
    if(list.rows.length<2)throw Error(loc('Select at least two images','2枚以上を選択してください'));
    await api.openCompare(list.id,list.rows.map(r=>r.index));
  });
  action('libprompts',actionLabel('promptDiff'),list=>generationTools.compare(list));
  for(const [verb,label] of [['create',loc('Create','新規作成')],['rename',loc('Rename','名前変更')],['delete',loc('Delete category','カテゴリー削除')]]){
    workAction(controls,label,handle(async()=>{
      const old=category.value,next=name.value.trim();
      if(verb!=='create'&&!old)throw Error(loc('Select a category first','カテゴリーを選択してください'));
      if(verb!=='delete'&&(!next||/[,、]|^\/|\/$|\/\//.test(next)))throw Error(loc('Enter a category name','カテゴリー名を入力してください'));
      if(verb==='delete'&&!confirm(loc('Remove this category and its subcategories? Images are kept.','このカテゴリーと下位カテゴリーを解除しますか？画像は残ります。')))return;
      const names=collectCategories(records);
      const remap=arr=>[...new Set(arr.flatMap(c=>!isUnder(c,old)?[c]:verb==='delete'?[]:[next+c.slice(old.length)]))];
      if(verb==='create')names.push(next);
      else await changeReviews(records.filter(r=>r.categories?.some(c=>isUnder(c,old))),r=>r.categories=remap(r.categories));
      put('categoryNames',verb==='create'?names:remap(names));name.value='';await load();
    }),'category'+verb);
  }
  workAction(controls,loc('Export JSON','JSON書き出し'),()=>{
    const entries=records.map(({path,originalPath,categories,tags,note,basket})=>({path:originalPath||path,categories,tags,note,basket})).filter(r=>r.categories?.length||r.tags?.length||r.note||r.basket);
    const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,categories:collectCategories(records),entries},null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='EZ-image-library.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  });
  const input=workField(controls,loc('Import JSON','JSON読み込み'),'importLibrary','file','');input.accept='.json';
  input.onchange=handle(async()=>{
    const obj=JSON.parse(await input.files[0].text());
    const strings=v=>Array.isArray(v)&&v.every(t=>typeof t==='string');
    if(obj.version!==1||!strings(obj.categories)||!Array.isArray(obj.entries)||!obj.entries.every(r=>
      typeof r.path==='string'&&/^(?:[a-z]:\\|\\\\[^\\]+\\)/i.test(r.path)&&!r.path.includes('\0')&&
      strings(r.categories||[])&&strings(r.tags||[])&&typeof (r.note??'')==='string'))throw Error(loc('Invalid library','読み込み形式が正しくありません'));
    if(!confirm(obj.entries.length+loc(' entries. Merge with existing tags and notes?',' 件を現在の分類・メモに統合しますか？')))return;
    await changeReviews(obj.entries,(r,item)=>{
      for(const k of ['categories','tags'])r[k]=[...new Set([...(r[k]||[]),...(item[k]||[])])];
      if(item.note&&item.note!==r.note)r.note=[r.note,item.note].filter(Boolean).join('\n');
      if(item.basket===true)r.basket=true;
    });
    put('categoryNames',[...new Set([...categoryNames(),...obj.categories])]);await load();
  });
  source.onchange=category.onchange=query.oninput=handle(filter);
  await load();
}
function setupRenameTokens(){
  const line=workRow($('templateFields'));
  for(const tag of ['model','seed','width','height','date','created','modified','連番']){
    const value=tag==='連番'?'###':'{'+tag+'}';
    workAction(line,value,()=>{
      const input=$('renameTemplate');input.setRangeText(value,input.selectionStart,input.selectionEnd,'end');input.focus();
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
  }
  workNode($('templateFields'),'small',loc('Date uses Exif original or file creation time. Missing fields stop the rename.','date はExif撮影日時、なければ作成日時です。値がない項目があると変更を止めます。'));
}
setupRenameTokens();
