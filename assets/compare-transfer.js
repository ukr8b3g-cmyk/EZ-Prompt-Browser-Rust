'use strict';
function selectedRows(){
  if(!data)return [];
  if(viewing)return [data.visible[selected]].filter(Boolean);
  if(batchScope===data.id&&batchIndices.size){
    return [...batchIndices].sort((a,b)=>a-b).map(i=>data.visible[i]).filter(Boolean);
  }
  return data.visible[selected]?[data.visible[selected]]:[];
}
async function openCompare(){
  const rows=selectedRows();
  if(rows.length<2||batchEntries.size)return;
  endPeek();
  try { await api.openCompare(data.sourceId,rows.map(row=>row.index)); }
  catch(error){ failure(error); }
}
$('compareSelected').onclick=openCompare;
$('moveSelected').onclick=()=>transferSelection('move');
function updateMoveSelection(){
  $('moveSelected').disabled=!data||Boolean(data.archive)||selectedIds().length===0;
}

let transferring=false;
async function transferSelection(mode,collection=null){
  if(transferring||renaming||job)return msg(tr('処理の完了を待ってください'));
  const ids=collection?collection.rows.map(r=>r.index):selectedIds();
  if(!ids.length)return;
  const folder=data?.dir,source=collection?.id||data.sourceId;
  const verb=mode==='copy'?tr('コピー'):tr('移動');
  transferring=true;
  try{
    await reflectMoves(await api.resumeRename());
    msg(ids.length+tr(' 枚の')+verb+tr('先を選択中…'));
    const opts=await chooseTransfer(mode,ids.length,folder||home);
    if(!opts){msg('');return;}
    const result=await api.transferFiles(source,ids,mode,null,null,opts);
    if(!result){msg('');updateStatus();return;}
    rememberFolder(opts);
    await reflectMoves(result);
    if(folder&&comparePath(data?.dir,folder))await refreshFolder();
    const count=result.moves.filter(r=>mode==='copy'||!r.copy).length;
    msg((result.total&& !result.id?result.total:count)+' / '+ids.length+tr(' 枚を')+verb+tr('しました')+(result.error?' ／ '+result.error:''));
    return result;
  }catch(e){failure(e);}
  finally{transferring=false;}
}
