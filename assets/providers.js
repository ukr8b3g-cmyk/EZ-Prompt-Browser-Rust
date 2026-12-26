(() => {
const basename=s=>String(s).split(/[\\/]/).pop();
const hf='https://huggingface.co', civ='https://civitai.com';
const inflight=new Map();
function safeLink(s){
  try{const u=new URL(s);return u.protocol==='https:' && !u.username && !u.password && !u.port && ['huggingface.co','civitai.com'].includes(u.hostname)?u.href:'';}catch{return '';}
}
function cleanName(name){return basename(String(name||'')).replace(/\.(safetensors|ckpt|gguf|pt|pth|bin)$/i,'').trim();}
function repoRef(s){
  if(typeof s!=='string'||!s)return null;
  const u=safeLink(s);
  const parts=u && new URL(u).hostname==='huggingface.co'?new URL(u).pathname.slice(1).split('/'):String(s||'').split('/');
  if(parts.length!==2 && !u)return null;
  if(!parts.slice(0,2).every(x=>/^[\w.-]+$/.test(x)&&x!=='.'&&x!=='..')||parts.length<2)return null;
  return {id:parts.slice(0,2).join('/'),rev:['resolve','blob','tree'].includes(parts[2])?parts[3]:'',file:['resolve','blob'].includes(parts[2])?parts.slice(4).join('/'):''};
}
async function json(url,signal){
  signal.throwIfAborted();
  const value=await window.ezModelCall('providerJson',url);
  signal.throwIfAborted();return value;
}
const localHint=async(item,root)=>{const h=await window.ezModelCall('localHint',item,root);h.ref=repoRef(h.sourceRef);return h;};
async function fileHash(file,signal){
  signal.throwIfAborted();
  const token=crypto.randomUUID();
  const cancel=()=>window.ezModelCall('cancelFileHash',token).catch(()=>{});
  signal.addEventListener('abort',cancel,{once:true});
  try{return await window.ezModelCall('fileHash',file,token);}
  finally{signal.removeEventListener('abort',cancel);}
}
async function resolveItem(item,root,signal){
  signal.throwIfAborted();
  let hint=root?await localHint(item,root):{};
  signal.throwIfAborted();
  if(item.hash && hint.hash && !hint.hash.toLowerCase().startsWith(item.hash.toLowerCase()))hint={};
  const verified=hint.hash && (!item.hash || hint.hash.toLowerCase().startsWith(item.hash.toLowerCase()))?hint.hash:'';
  const hash=verified||item.hash||(!item.version&&!hint.version&&hint.file?await fileHash(hint.file,signal):'');
  signal.throwIfAborted();
  const version=item.version||(!item.hash||verified?hint.version:'');
  const ref=repoRef(item.ref)||hint.ref;
  const name=cleanName(item.name);
  // Only identifiers travel to providers. Prompts, folder paths and images stay local.

  async function civitai(){
    const fetchSignal=AbortSignal.any([signal,AbortSignal.timeout(9000)]);
    if(version||hash){
      const routes=[];
      if(version)routes.push([String(version),item.version?'バージョンID':'ローカル配布情報']);
      if(hash)routes.push(['by-hash/'+hash,item.hash?(item.hash.length<64?'短縮ハッシュ一致':'ハッシュ一致'):'ローカルファイル照合']);
      for(const [route,match] of routes){
        const d=await json(civ+'/api/v1/model-versions/'+route,fetchSignal);
        if(!d?.modelId||!d.id)continue;
        const hashes=(d.files||[]).map(f=>f.hashes).filter(Boolean);
        if(hash&&hashes.length){
          const wanted=hash.toLowerCase();
          const matches=hashes.some(h=>h.SHA256?.toLowerCase().startsWith(wanted)||
            ['AutoV3','AutoV2','AutoV1'].some(type=>h[type]?.toLowerCase()===wanted));
          if(!matches)continue;
        }
        const previews=(d.images||[]).filter(im=>im.type!=='video'&&/^https:\/\/image\.civitai\.com\//.test(im.url)).slice(0,2).map(im=>im.url);
        return [{label:d.model?.name||item.name,version:d.name,type:d.model?.type,hash:item.hash||hash||'',url:civ+'/models/'+d.modelId+'?modelVersionId='+d.id,previews,match}];
      }
    }
    return [];
  }
  async function huggingface(){
    const fetchSignal=AbortSignal.any([signal,AbortSignal.timeout(9000)]);
    let repos=ref?[{id:ref.id}]:[];
    if(!repos.length && hash?.length===64 && name){
      const list=q=>json(hf+'/api/models?limit=4&expand=siblings&search='+encodeURIComponent(q),fetchSignal);
      repos=await list(name)||[];

    }
    const results=[];
    for(const r of repos){
      if(!repoRef(r.id))continue;
      const base=hf+'/'+r.id;
      const rev=ref?.rev||'main';
      const verifyFiles=ref || hash?.length===64;
      const d=verifyFiles?await json(hf+'/api/models/'+r.id+'/revision/'+encodeURIComponent(decodeURIComponent(rev))+'?blobs=true',fetchSignal):r;
      if(!d)continue;
      const files=d.siblings||[];
      const same=hash?.length===64 && files.find(f=>f.lfs?.sha256?.toLowerCase()===hash.toLowerCase());
      const target=same||(ref?.file?files.find(f=>f.rfilename===decodeURIComponent(ref.file)):files.find(f=>basename(f.rfilename).toLowerCase()===basename(item.name||'').toLowerCase()));
      if(!same && !ref)continue;
      if(hash?.length===64 && target?.lfs?.sha256 && !same)continue;
      if(ref?.file && !target)continue;
      const link=target?base+'/blob/'+encodeURIComponent(d.sha||rev)+'/'+target.rfilename.split('/').map(encodeURIComponent).join('/'):base;
      results.push({label:r.id+(target?' / '+target.rfilename:''),url:link,match:same?'ハッシュ一致':target?'配布元ファイル':'配布元リポジトリ'});
      if(same)break;
    }return results;
  }
  const responses=await Promise.allSettled([civitai(),huggingface()]);
  return {links:responses.flatMap(r=>r.status==='fulfilled'?r.value:[]),errors:responses.flatMap((r,i)=>r.status==='rejected'?[(i?'Hugging Face':'Civitai')+'：'+String(r.reason?.message||'通信エラー')]:[])};
}
function lookup(item,root){
  if(!item || !['LoRA','モデル'].includes(item.kind) || typeof item.name!=='string' || item.name.length>1024)throw Error('モデル情報が不正です');
  const clean={kind:item.kind,name:item.name,ref:item.ref,hash:/^[a-f0-9]{8,64}$/i.test(item.hash)?item.hash:'',version:/^[1-9]\d{0,12}$/.test(item.version)?item.version:''};
  const key=lookupKey(clean,root);
  if(!inflight.has(key)){
    const controller=new AbortController();
    const job={controller};
    job.promise=resolveItem(clean,root,controller.signal).then(result=>{
      controller.signal.throwIfAborted();return result;
    }).finally(()=>{if(inflight.get(key)===job)inflight.delete(key);});
    inflight.set(key,job);
  }
  return inflight.get(key).promise;
}
function lookupKey(item,root){return JSON.stringify([root?root.toLowerCase():'',item.kind,item.name,item.hash?.toLowerCase()||'',String(item.version||''),item.ref||'']);}
function keepLookups(items,root){
  const wanted=new Set(items.map(r=>lookupKey(r,root)));
  for(const [key,job] of inflight)if(!wanted.has(key)){job.controller.abort();inflight.delete(key);}
}

window.ezModels={resolveModel:lookup,keepModels:async(...v)=>keepLookups(...v),refreshModels:()=>window.ezModelCall('clearModelIndex'),modelCover:(...v)=>window.ezModelCall('modelCover',...v)};
})();
