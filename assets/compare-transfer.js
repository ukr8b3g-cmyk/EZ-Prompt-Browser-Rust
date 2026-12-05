'use strict';
function selectedRows(){
  if(!data)return [];
  if(viewing)return [data.visible[selected]].filter(Boolean);
  if(batchScope===data.id&&batchIndices.size){
    return [...batchIndices].sort((a,b)=>a-b).map(i=>data.visible[i]).filter(Boolean);
  }
  return data.visible[selected]?[data.visible[selected]]:[];
}
const compareDialog=$('compareDialog'),compareGrid=$('compareGrid');
function comparisonPane(row){
  const pane=document.createElement('section');
  const frame=document.createElement('div'),image=document.createElement('img');
  frame.className='compareFrame';
  image.alt=row.name;image.loading='lazy';image.decoding='async';
  image.onerror=()=>{frame.textContent=tr('画像を読み込めません');};
  image.src='/image/'+data.sourceId+'/'+row.index;
  frame.append(image);
  const controls=document.createElement('div'),caption=document.createElement('span');
  controls.className='compareControls';
  caption.textContent=row.name;caption.title=row.name;
  image.onload=()=>{const details=[row.name,image.naturalWidth+' × '+image.naturalHeight,row.ext.toUpperCase(),row.bytes.toLocaleString(language)+' B'];caption.textContent=details.join('　');caption.title=details.join(' · ');};
  let turns=0;
  function rotate(delta){
    turns=(turns+delta+4)%4;
    image.classList.toggle('quarterTurn',Boolean(turns%2));
    image.style.transform='rotate('+turns*90+'deg)';
  }
  controls.append(caption);
  for(const [symbol,label,step] of [['↶',tr('左に90°回転'),-1],['↷',tr('右に90°回転'),1]]){
    const control=button(symbol,()=>rotate(step),label);
    control.setAttribute('aria-label',row.name+tr('を')+label);
    controls.append(control);
  }
  pane.append(frame,controls);
  return pane;
}
function openCompare(){
  const rows=selectedRows();
  if(rows.length<2||compareDialog.open)return;
  endPeek();
  compareGrid.style.setProperty('--columns',rows.length===2||rows.length===4?2:3);
  compareGrid.classList.toggle('singleRow',rows.length<=3);
  $('compareCount').textContent=rows.length+tr(' 枚');
  compareGrid.replaceChildren(...rows.map(comparisonPane));
  compareDialog.showModal();
}
$('compareSelected').onclick=openCompare;
$('compareClose').onclick=()=>compareDialog.close();
compareDialog.onclose=()=>{
  compareGrid.replaceChildren();
  $('listing').focus({preventScroll:true});
};

let transferring=false;
async function transferSelection(mode){
  if(transferring||renaming||job)return msg(tr('処理の完了を待ってください'));
  const ids=selectedIds();
  if(!ids.length)return;
  const folder=data.dir,source=data.sourceId;
  const verb=mode==='copy'?tr('コピー'):tr('移動');
  transferring=true;
  try{
    await reflectMoves(await api.resumeRename());
    msg(ids.length+tr(' 枚の')+verb+tr('先を選択中…'));
    const result=await api.transferFiles(source,ids,mode);
    if(!result){updateStatus();return;}
    await reflectMoves(result);
    if(comparePath(data?.dir,folder))await refreshFolder();
    const count=result.moves.filter(r=>mode==='copy'||!r.copy).length;
    msg((result.total&& !result.id?result.total:count)+' / '+ids.length+tr(' 枚を')+verb+tr('しました')+(result.error?' ／ '+result.error:''));
  }catch(e){failure(e);}
  finally{transferring=false;}
}
