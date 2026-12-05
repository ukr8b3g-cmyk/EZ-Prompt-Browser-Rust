let job=null,maintenancePaused=false;
$('prefs').addEventListener('close',()=>pump());
function displayBytes(n){
  return n>=ThumbCache.GiB?(n/ThumbCache.GiB).toFixed(2)+' GiB':n>=1048576?(n/1048576).toFixed(2)+' MiB':(n/1024).toFixed(1)+' KiB';
}
async function dbSummary(){
  const {groups,limit}=await ThumbCache.summary();
  groups.sort((a,b)=>b.bytes-a.bytes);
  const bytes=groups.reduce((sum,g)=>sum+g.bytes,0),count=groups.reduce((sum,g)=>sum+g.count,0);
  $('dbSummary').textContent=count.toLocaleString()+tr(' 件 · ')+displayBytes(bytes)+tr(' 使用 ／ 上限 ')+(limit/ThumbCache.GiB).toLocaleString('ja',{maximumFractionDigits:8})+' GiB';
  $('cacheLimit').value=String(limit/ThumbCache.GiB);
  const volumes=new Map();
  for(const g of groups){const drive=g.folder.match(/^(?:[a-z]:|\\\\[^\\]+\\[^\\]+)/i)?.[0]||g.folder;volumes.set(drive,(volumes.get(drive)||0)+g.bytes);}
  $('driveTotals').textContent=[...volumes].map(([drive,bytes])=>drive.toUpperCase()+'　'+displayBytes(bytes)).join('　｜　');
  const list=$('cacheFolders'),previous=list.value||data?.dir.toLowerCase();
  list.replaceChildren(...groups.map(g=>new Option(g.folder+'　'+displayBytes(g.bytes)+'　('+g.count.toLocaleString()+tr(' 件)'),g.folder)));
  list.value=previous;if(list.selectedIndex<0&&groups.length)list.selectedIndex=0;
  $('clearFolderThumbs').disabled=!!job||!groups.length;
}
const maintenanceButtons=['cleanDB','rebuild','clearFolderThumbs','applyLimit','catalogRun'];
async function runJob(action,{pause=false}={}){
  if(job)return;
  const task={stop:false};job=task;$('stopJob').hidden=false;
  for(const id of maintenanceButtons)$(id).disabled=true;
  try{
    if(pause){
      maintenancePaused=true;
      while(workers.some(w=>w.busy))await new Promise(r=>setTimeout(r,15));
    }
    await action(task);
  }catch(e){$('jobStatus').textContent=tr('処理を完了できませんでした：')+e.message;}
  finally{
    maintenancePaused=false;$('stopJob').hidden=true;
    await dbSummary().catch(failure);job=null;
    for(const id of maintenanceButtons)$(id).disabled=false;
    $('clearFolderThumbs').disabled=!$('cacheFolders').options.length;pump();
  }
}
$('stopJob').onclick=()=>{if(job)job.stop=true;};
$('applyLimit').onclick=()=>runJob(async()=>{
  const input=$('cacheLimit'),limit=Math.floor(input.valueAsNumber*ThumbCache.GiB);
  if(!input.reportValidity()||!Number.isSafeInteger(limit)||limit<=0)throw Error(tr('正の上限を入力してください'));
  await ThumbCache.change({limit});$('jobStatus').textContent=tr('上限を適用しました');
},{pause:true});
$('clearFolderThumbs').onclick=()=>runJob(async()=>{
  const folder=$('cacheFolders').value;if(!folder)return;
  await ThumbCache.change({folder});
  $('jobStatus').textContent=folder+tr(' のサムネイルを削除しました');
},{pause:true});
$('cleanDB').onclick=()=>runJob(async task=>{
  let after,removed=0,checked=0;
  while(!task.stop){
    const keys=await ThumbCache.keys(after,128);if(!keys.length)break;
    after=keys.at(-1);const stale=await api.obsolete(keys);
    if(stale.length)await ThumbCache.change({keys:stale});
    removed+=stale.length;checked+=keys.length;
    $('jobStatus').textContent=checked.toLocaleString()+tr(' 件を照合');
  }
  for(const key of modelCache.keys())if(!cachedModel(key))modelCache.delete(key);
  put('modelMatchesExactV2',Object.fromEntries(modelCache));
  $('jobStatus').textContent=(task.stop?tr('中止 · '):tr('整理完了 · '))+removed+tr(' 件の古いサムネイルを削除');
});
$('rebuild').onclick=()=>runJob(task=>registerCatalog(task,{dir:data?.dir,thumb:true,force:true}));
