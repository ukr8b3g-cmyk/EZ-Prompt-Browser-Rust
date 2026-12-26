let resourceGeneration=0,resourceTimer,shownResources=[];
let interestTimer;
const modelCache=new Map(Object.entries(saved('modelMatchesExactV2',{})));
const coverCache=new Map();
let saveModelsTimer;
function flushModelCache(){
  if(!saveModelsTimer)return;
  clearTimeout(saveModelsTimer);saveModelsTimer=null;
  // A full browser profile must not turn a successful lookup into an error.
  try{put('modelMatchesExactV2',Object.fromEntries(modelCache));}
  catch(error){console.warn('Model cache could not be saved',error);}
}
window.addEventListener('pagehide',flushModelCache);
function modelKey(r){return JSON.stringify([r.kind,r.name,r.hash?.toLowerCase()||'',r.version||'',r.ref||'']);}
function cachedModel(key){
  const value=modelCache.get(key);
  if(!value)return null;
  const age=Date.now()-value.time;
  const ttl=value.result.errors.length?60_000:value.result.links.length?30*86400000:86400000;
  return age<ttl?value.result:null;
}
function externalLink(row){
  return button(row.label||row.url,()=>api.external(row.url).catch(failure),row.url);
}
function putCover(item,src,alt){
  let img=item.querySelector('.modelCover');
  if(!img){img=document.createElement('img');img.className='modelCover';item.prepend(img);}
  img.alt=alt;img.title=alt;img.onerror=()=>img.remove();img.src=src;
}
function providerThumbnail(url){
  const img=document.createElement('img');img.className='providerThumb';img.alt=tr('配布元の作例');
  img.loading='lazy';img.referrerPolicy='no-referrer';img.onload=()=>{img.dataset.loaded='true';};
  const small=url.replace('/original=true/','/width=144/');
  img.onerror=()=>{if(img.src!==url)img.src=url;else img.remove();};
  img.src=small;return img;
}
function showMatch(node,result,showPreviews){
  node.replaceChildren();
  for(const row of result?.links||[]){
    const line=document.createElement('details');line.className='matchLine';line.open=true;
    const source=new URL(row.url).hostname==='civitai.com'?'Civitai':'Hugging Face';
    const heading=document.createElement('summary');heading.textContent=source+tr(' リソース');line.append(heading);
    const card=document.createElement('div');card.className='providerCard';line.append(card);
    const title=document.createElement('b');title.textContent=row.label;card.append(title);
    if(row.version||row.type){const version=document.createElement('small');version.textContent=[row.version,row.type].filter(Boolean).join(' / ');card.append(version);}
    const evidence=document.createElement('small');evidence.textContent=row.hash?'Hash　'+row.hash.slice(0,12):row.match;evidence.title=[row.match,row.hash].filter(Boolean).join(' · ');card.append(evidence);
    if(showPreviews&&row.previews?.length){
      const images=document.createElement('div');images.className='providerImages';
      for(const url of row.previews)images.append(providerThumbnail(url));
      card.append(images);
    }
    card.append(externalLink({...row,label:source+tr('で開く')}));node.append(line);
  }
  if(result&&!result.links.length){
    const status=document.createElement('small');status.textContent=result.errors.length?tr('配布元の照合に失敗'):tr('配布元を特定できません');
    if(result.errors.length)status.title=result.errors.join(' / ');node.append(status);
  }
}
function resourceCacheKey(r){
  const parts=[options.modelDir,modelKey(r)];
  if(r.kind==='LoRA'&&r.hash?.length===12)parts.push('AutoV3');
  return JSON.stringify(parts);
}
function showDialogResources(dialog,items){
  const panel=document.createElement('details'),summary=document.createElement('summary');
  panel.id='dialogResources';panel.open=saved('showPromptResources',true);
  summary.textContent=loc('Models and resources','使用モデル・リソース')+' ('+items.length+')';
  panel.append(summary);dialog.append(panel);
  panel.ontoggle=()=>put('showPromptResources',panel.open);
  const links=new Map();
  for(const item of items){
    const row=document.createElement('div'),name=document.createElement('span');
    row.className='resourceInfo';
    const full=item.name||item.hash||'#'+item.version;
    name.textContent=[tr(item.kind),full,item.strength?'× '+item.strength:'',item.region].filter(Boolean).join('  ');
    name.title=[item.hash,item.version?'Civitai #'+item.version:''].filter(Boolean).join(' · ');
    row.append(name);
    if(item.name)row.append(button(loc('Copy name','名前をコピー'),()=>copyText(item.name,item.kind==='モデル'?'Model':item.kind)));
    const key=resourceCacheKey(item);
    const source=document.createElement('div');source.className='sourceLinks';
    if(item.version)source.dataset.version=item.version;
    row.append(source);panel.append(row);
    if(!links.has(key))links.set(key,[]);
    links.get(key).push(source);
  }
  function paint(key,result){
    for(const el of links.get(key)||[]){
      el.replaceChildren();
      if(el.dataset.version&&!result?.links?.some(link=>new URL(link.url).hostname==='civitai.com')){
        const id=document.createElement('small');
        id.textContent='Civitai #'+el.dataset.version;el.append(id);
      }
      for(const link of result?.links||[]){
        const provider=new URL(link.url).hostname==='civitai.com'?'Civitai':'Hugging Face';
        const b=externalLink({...link,label:provider+' ↗'});
        b.title=[link.label,link.version,link.match,link.url].filter(Boolean).join('\n');
        el.append(b);
      }
    }
  }
  for(const key of links.keys())paint(key,cachedModel(key));
  // Observe the existing lookup; opening the dialog never starts a second request.
  const onMatch=e=>paint(e.detail.key,e.detail.result);
  $('modelRows').addEventListener('modelmatch',onMatch);
  dialog.addEventListener('close',()=>$('modelRows').removeEventListener('modelmatch',onMatch),{once:true});
}
function displayResources(items,force=false){
  shownResources=items;
  const gen=++resourceGeneration;clearTimeout(resourceTimer);
  clearTimeout(interestTimer);
  const lookup=force||options.autoLookup;
  const keep=()=>api.keepModels(lookup?items:[],options.modelDir).catch(failure);
  if(items.length||!lookup)keep();
  else interestTimer=setTimeout(keep,120);
  const box=$('modelRows');box.replaceChildren();$('resources').hidden=!items.length;
  const pending=[];
  for(const r of items){
    const item=document.createElement('div');item.className='modelRow';
    const title=document.createElement('strong');const fullName=r.name||r.hash||'#'+r.version;
    title.title=[fullName,r.region,r.name&&r.version?'Civitai #'+r.version:''].filter(Boolean).join('\n');
    title.textContent=tr(r.kind)+'　'+(r.ref===r.name?r.name:fullName.split(/[\\/]/).at(-1))+(r.strength?'　× '+r.strength:'')+(r.region?'　'+r.region.split(' · ')[0]:'');
    item.append(title);box.append(item);
    if(!['モデル','LoRA'].includes(r.kind))continue;
    const cacheKey=resourceCacheKey(r),node=document.createElement('div');item.append(node);
    const cached=cachedModel(cacheKey);showMatch(node,cached,lookup);
    if(options.modelDir){
      if(!coverCache.has(cacheKey)){
        if(coverCache.size>=96)coverCache.delete(coverCache.keys().next().value);
        coverCache.set(cacheKey,api.modelCover(r,options.modelDir).catch(()=>''));
      }
      coverCache.get(cacheKey).then(src=>{if(src&&gen===resourceGeneration)putCover(item,src,tr('ローカルモデルのプレビュー'));});
    }
    if(lookup && (force||!cached))pending.push({r,cacheKey,node});
  }
  resourceTimer=setTimeout(async()=>{
    let cursor=0;
    async function resolveNext(){
      while(cursor<pending.length){
        const {r,cacheKey,node}=pending[cursor++];
        if(gen!==resourceGeneration)return;
        node.append(tr('照合中…'));
        try{
          const result=await api.resolveModel(r,options.modelDir);
          if(gen!==resourceGeneration)return;
          modelCache.set(cacheKey,{time:Date.now(),result});
          if(modelCache.size>1200)modelCache.delete(modelCache.keys().next().value);
          if(!saveModelsTimer)saveModelsTimer=setTimeout(flushModelCache,500);
          showMatch(node,result,lookup);
          box.dispatchEvent(new CustomEvent('modelmatch',{detail:{key:cacheKey,result}}));
        }catch(e){if(gen===resourceGeneration)node.textContent=tr('照合できませんでした。再照合できます。');}
      }
    }
    await Promise.all(Array.from({length:Math.min(2,pending.length)},resolveNext));
  },force?0:160);
}
$('retryModels').onclick=async()=>{
  const gen=resourceGeneration,items=shownResources;
  try{
    coverCache.clear();
    await api.refreshModels();
    if(gen===resourceGeneration)displayResources(items,true);
  }catch(error){if(gen===resourceGeneration)failure(error);}
};
