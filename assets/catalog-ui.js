'use strict';
function askWorker(worker,payload){
  return new Promise((ok,fail)=>{
    worker.onmessage=e=>ok(e.data);worker.onerror=e=>fail(Error(e.message));worker.postMessage(payload);
  });
}
const catalogMode=document.createElement('select');
catalogMode.id='catalogMode';catalogMode.ariaLabel=loc('Generation data to save','生成情報の保存内容');
catalogMode.add(new Option(loc('Settings only','主要設定のみ'),'settings'));
catalogMode.add(new Option(loc('Include prompts','プロンプトも含める'),'prompts'));
$('catalogGen').closest('label').after(catalogMode);
catalogMode.disabled=!$('catalogGen').checked;
$('catalogGen').onchange=()=>{catalogMode.disabled=!$('catalogGen').checked;if(catalogMode.disabled)catalogMode.value='settings'};
const catalogNote=document.createElement('small');
catalogNote.textContent=loc('Optional registration replaces the selected files’ catalog data. Up to 256 KiB of generation data per image. Larger records are skipped.','生成情報の登録は任意です。対象画像の登録済み生成情報を置き換えます。1枚につき256 KiBを超える生成情報は登録を見送ります。');
$('catalogRun').parentElement.after(catalogNote);
async function registerCatalog(task,{dir,recursive=false,info=false,thumb=false,gen=false,force=false}){
  if(!data)return;
  if(!info&&!thumb&&!gen)throw Error(tr('登録する項目を選んでください'));
  const compact=gen?catalogMode.value:null;
  if(gen&&!confirm(catalogMode.selectedOptions[0].text+' — '+loc('Replace generation data for these images?','対象画像のカタログ生成情報をこの内容で登録・更新しますか？')))return;
  $('jobStatus').textContent=tr('対象画像を確認中…');
  const scan=await api.startRebuild(data.sourceId,dir,recursive);
  const imageWorker=thumb?new Worker('thumb.js'):null,metaWorker=gen?new Worker('metadata.js'):null;
  let done=0,errors=0,skip=0,oversize=0,pending=[],pendingBytes=0;
  async function flush(){
    if(pending.length){await api.catalogSave(scan.id,pending);pending=[];pendingBytes=0;}
  }
  try{
    for(const [index,row] of scan.rows.entries()){
      if(task.stop)break;
      const url='/image/'+scan.id+'/'+index;let generation=null;
      if(thumb){
        const reply=await askWorker(imageWorker,{key:rowStat(row,scan.dir).key,url,force,catalog:true});
        if(reply.error)errors++;
      }
      if(gen){
        if(rawPattern.test(row.name)||/\.(psd|psp|pspimage)$/i.test(row.name))skip++;
        else{
          const reply=await askWorker(metaWorker,{url,name:row.name,compact});
          if(reply.error)errors++;
          else if(reply.oversize)oversize++;
          else if(reply.record){generation=reply.record;pendingBytes+=reply.length}
          else skip++;
        }
      }
      if(info||generation)pending.push({index,info,generation});
      done++;
      if(pending.length>=32||pendingBytes>=524288)await flush();
      if(done%16===0||thumb)$('jobStatus').textContent=(force?tr('サムネイル再構築 '):tr('登録中 '))+done.toLocaleString()+' / '+scan.rows.length.toLocaleString();
    }
    await flush();
  }finally{
    imageWorker?.terminate();metaWorker?.terminate();await api.endRebuild(scan.id);
  }
  $('jobStatus').textContent=(task.stop?tr('中止'):force?tr('再構築完了'):tr('登録完了'))+' · '+done.toLocaleString()+tr(' 枚 ／ エラー ')+errors+tr(' 件')+(skip?loc(' · Unsupported ',' ／ 対象外 ')+skip:'')+(oversize?loc(' · Over 256 KiB: ',' ／ 256 KiB超過 ')+oversize:'');
}
$('catalogPick').onclick=async()=>{const dir=await api.pick();if(dir)$('catalogDir').value=dir;};
$('catalogRun').onclick=()=>runJob(task=>registerCatalog(task,{
  dir:$('catalogDir').value.trim()||data?.dir,recursive:$('catalogRecursive').checked,
  info:$('catalogInfo').checked,gen:$('catalogGen').checked,thumb:$('catalogThumb').checked
}));
let querySequence=0;
async function findCatalog(){
  const seq=++querySequence,list=$('catalogResults');
  try{
    const rows=await api.catalogSearch($('catalogQuery').value);
    if(seq!==querySequence)return;
    list.replaceChildren();
    const count=document.createElement('p');count.textContent=rows.length>100?tr('先頭の100件を表示'):rows.length+tr(' 件');list.append(count);
    for(const row of rows.slice(0,100)){
      const link=button(row.path,async()=>{$('prefs').close();await openPath(row.path,{restore:{criteria:{}}});},row.path);
      list.append(link);
    }
  }catch(e){if(seq===querySequence)list.textContent=e.message;}
}
$('catalogFind').onclick=findCatalog;
$('catalogQuery').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();void findCatalog();}};
