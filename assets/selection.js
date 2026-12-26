'use strict';
const labelNames={red:tr('赤'),yellow:tr('黄'),green:tr('緑'),blue:tr('青'),purple:tr('紫')};
const emptyReview=Object.freeze({checked:false,rating:0,color:''});
function reviewKey(path){return path.toLowerCase().replaceAll('/','\\').replace(/([^\\])\\{2,}/g,'$1\\');}
const selectionDB=new Promise((resolve,reject)=>{
  const req=indexedDB.open('ez-selection',2);
  req.onupgradeneeded=e=>{
    const store=e.oldVersion?req.transaction.objectStore('files'):req.result.createObjectStore('files',{keyPath:'path'});
    store.createIndex('folder','folder');
    if(!e.oldVersion){
      for(const path of saved('marks',[]))if(typeof path==='string'){
        const key=reviewKey(path);store.put({...emptyReview,path:key,folder:folderKey(key),checked:true});
      }
    }else{
      const cursor=store.openCursor();
      cursor.onsuccess=()=>{const c=cursor.result;if(c){c.update({...c.value,folder:folderKey(c.key)});c.continue();}};
    }
  };
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
});
function folderKey(file){return file.slice(0,file.lastIndexOf('\\')+1);}
async function readSelections(dir,recursive){
  const db=await selectionDB, prefix=reviewKey(dir).replace(/\\$/,'')+'\\';
  return new Promise((resolve,reject)=>{
    const store=db.transaction('files').objectStore('files');
    const request=recursive?store.getAll(IDBKeyRange.bound(prefix,prefix+'\uffff')):store.index('folder').getAll(prefix);
    request.onsuccess=()=>resolve(new Map(request.result.map(record=>[record.path,record])));
    request.onerror=()=>reject(request.error);
  });
}
function reviewOf(row){return row && data.reviews.get(row.key)||emptyReview;}
function reviewPasses(r,c){
  return (!c.marked||r.checked) && (!c.stars||(c.stars==='none'?r.rating===0:r.rating>=Number(c.stars))) &&
    (!c.label||(c.label==='none'?!r.color:r.color===c.label));
}
async function editReview(row,field,value){
  if(!row)return;
  const key=row.key,db=await selectionDB;
  const record=await new Promise((resolve,reject)=>{
    const tx=db.transaction('files','readwrite'),store=tx.objectStore('files'),req=store.get(key);
    let next;
    req.onsuccess=()=>{
      next={...emptyReview,...req.result,path:key,folder:folderKey(key)};
      next[field]=field==='checked'?!next.checked:value;
      if(hasReview(next))store.put(next);else store.delete(key);
    };
    tx.oncomplete=()=>resolve(next);tx.onabort=()=>reject(tx.error);
  });
  if(!data)return;
  const i=data.visible.findIndex(r=>r.key===key);
  if(!data.all.some(r=>r.key===key))return;
  data.reviews.set(key,record);
  if(i>=0 && !reviewPasses(record,criteria())){applyList({editedIndex:i});return;}
  if(tiles.has(i))paintReview(tiles.get(i),record);
  if(selected===i)paintInspector();
}
function editSelected(field,value){if(selected>=0)void editReview(data.visible[selected],field,value).catch(failure);}
function reviewControls(){
  const bar=document.createElement('div');bar.className='reviewControls';
  for(const [field,label] of [['rating',tr('星評価')],['checked',tr('チェック')],['color',tr('色ラベル')]]){
    const b=document.createElement('button');b.type='button';b.dataset.field=field;b.className='review-'+field;b.title=label;if(field==='color')b.dataset.caption=label;bar.append(b);
  }
  return bar;
}
function paintReview(parent,r){
  const bar=parent.querySelector('.reviewControls');if(!bar)return;
  const [rating,check,color]=bar.children;
  rating.textContent=r.rating?'★'+r.rating:'☆';rating.dataset.used=String(!!r.rating);rating.title=tr('星評価：')+(r.rating||tr('未評価'));
  check.textContent=r.checked?'✓':'□';check.dataset.used=String(r.checked);check.setAttribute('aria-pressed',String(r.checked));check.title=r.checked?tr('チェックを外す (M)'):tr('チェックする (M)');
  color.dataset.color=r.color;color.dataset.used=String(!!r.color);color.title=tr('色ラベル：')+(labelNames[r.color]||tr('なし'));
  for(const b of bar.children)b.setAttribute('aria-label',b.title);
}
function paintInspector(){
  const parent=$('reviewInspector');parent.hidden=selected<0;
  if(selected>=0)paintReview(parent,reviewOf(data.visible[selected]));
  if($('imageNotes'))showNotes(selected>=0?reviewOf(data.visible[selected]):null);
}
function closePicker(){const p=$('reviewPicker');if(p.matches(':popover-open'))p.hidePopover();}
function reviewAction(e){
  const b=e.target.closest('[data-field]');if(!b)return;
  e.stopPropagation();
  const tile=b.closest('.tile'),index=tile?Number(tile.dataset.index):selected;
  if(index<0)return;
  if(index!==selected)choose(index);
  const row=data.visible[index],field=b.dataset.field;
  closePicker();
  if(field==='checked'){void editReview(row,field).catch(failure);return;}
  const picker=$('reviewPicker');picker.replaceChildren();
  const choices=field==='rating'?Array.from({length:6},(_,i)=>[i,i?'★ '+i:tr('未評価')]):[['',tr('なし')],...Object.entries(labelNames)];
  for(const [value,label] of choices){
    const option=button(label,()=>{closePicker();void editReview(row,field,value).catch(failure);});
    option.dataset.color=field==='color'?value:'';option.setAttribute('aria-pressed',String(reviewOf(row)[field]===value));picker.append(option);
  }
  picker.showPopover();const r=b.getBoundingClientRect();
  picker.style.left=Math.max(4,Math.min(innerWidth-picker.offsetWidth-4,r.left))+'px';
  picker.style.top=(r.bottom+picker.offsetHeight>innerHeight?r.top-picker.offsetHeight:r.bottom)+'px';
}
$('reviewInspector').append(reviewControls());$('reviewInspector').onclick=reviewAction;
for(const [key,label] of Object.entries(labelNames))$('labelFilter').add(new Option(label,key));
for(let i=1;i<=5;i++)$('starFilter').add(new Option('★'+i+(i<5?tr('以上'):''),String(i)));
