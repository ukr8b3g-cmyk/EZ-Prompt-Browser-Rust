'use strict';
function askWorker(worker,payload){
  return new Promise((ok,fail)=>{
    worker.onmessage=e=>ok(e.data);worker.onerror=e=>fail(Error(e.message));worker.postMessage(payload);
  });
}
async function registerCatalog(task,{dir,recursive=false,info=false,thumb=false,gen=false,force=false}){
  if(!data)return;
  if(!info&&!thumb&&!gen)throw Error(tr('登録する項目を選んでください'));
  $('jobStatus').textContent=tr('対象画像を確認中…');
  const scan=await api.startRebuild(data.sourceId,dir,recursive);
  const imageWorker=thumb?new Worker('thumb.js'):null,metaWorker=gen?new Worker('metadata.js'):null;
  let done=0,errors=0,skip=0,pending=[];
  async function flush(){
    if(pending.length){await api.catalogSave(scan.id,pending);pending=[];}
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
          const reply=await askWorker(metaWorker,{url,name:row.name});
          if(reply.error)errors++;else generation=reply;
        }
      }
      if(info||generation)pending.push({index,info,generation});
      done++;
      if(pending.length>=32)await flush();
      if(done%32===0||thumb||gen)$('jobStatus').textContent=(force?tr('サムネイル再構築 '):tr('登録中 '))+done.toLocaleString()+' / '+scan.rows.length.toLocaleString();
    }
    await flush();
  }finally{
    imageWorker?.terminate();metaWorker?.terminate();await api.endRebuild(scan.id);
  }
  $('jobStatus').textContent=(task.stop?tr('中止'):force?tr('再構築完了'):tr('登録完了'))+' · '+done.toLocaleString()+tr(' 枚 ／ エラー ')+errors+tr(' 件')+(skip?tr(' ／ PSD生成情報は対象外 ')+skip+tr(' 件'):'');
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
