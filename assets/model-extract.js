// Civitai arrays may be multiline and names can contain brackets or escaped quotes.
function civitaiEntries(parsed){
  const entries=[];
  function read(text){
    if(typeof text!=='string'||entries.length>=1024)return;
    const start=text.indexOf('[');
    if(start<0)return;
    let depth=0,quoted=false;
    for(let i=start;i<Math.min(text.length,start+131072);i++){
      const c=text[i];
      if(quoted){
        if(c==='\\')i++;
        else if(c==='"')quoted=false;
      }else if(c==='"')quoted=true;
      else if(c==='[')depth++;
      else if(c===']'&&--depth===0){
        try{
          const list=JSON.parse(text.slice(start,i+1));
          for(const item of list){
            if(item && typeof item==='object')entries.push(item);
            if(entries.length>=1024)break;
          }
        }catch{}
        return;
      }
    }
  }
  // Preserve multiline declarations beyond the single-line settings preview.
  const parameters=parsed.a1111||'';
  const settingsAt=parameters.search(/(?:^|[\r\n])[ \t]*(?:Steps|Sampler|CFG scale|Seed):/i);
  const raw=settingsAt>=0?parameters.slice(settingsAt):parsed.settings||'';
  const field=/(?:^|[,\r\n])\s*(?:civitai\s*)?resources\s*:\s*(?=\[)/i.exec(raw);
  if(field)read(raw.slice(field.index+field[0].length));
  for(const record of parsed.records||[]){
    if(/^PNG (?:civitai\s*)?resources$/i.test(record.label))read(record.value);
    else if(record.label==='PNG iTXt'&&/^(?:civitai\s*)?resources\n/i.test(record.value))read(record.value);
  }
  return entries;
}
function resourceItems(parsed){
  const raw=parsed.settings||'', native=parsed.resourceFields;
  const fields=new Map();
  for(const match of raw.matchAll(/(?:^|,\s*)(Model hash|Model|Lora hashes|Text Encoder|VAE):\s*("(?:\\.|[^"])*"|[^,\n]*)/gi))fields.set(match[1].toLowerCase(),match[2].replace(/^"|"$/g,'').trim());
  const resources=[];
  function add(kind,name,values={}){
    if(!name && !values.hash && !values.version)return;
    const item={kind,name:String(name||''),...values};
    if(!resources.some(r=>r.kind===kind&&r.name===item.name&&r.region===item.region&&r.strength===item.strength&&r.version===item.version))resources.push(item);
  }
  const names=native?(native.models?.length?native.models:[native.model]):[fields.get('model')];
  for(const name of names)add('モデル',name,{hash:names.length===1?fields.get('model hash')||'':''});
  const loraHashes=new Map();
  for(const v of (fields.get('lora hashes')||'').split(',')){
    const m=/^\s*(.+?):\s*([a-f0-9]{8,64})$/i.exec(v);if(m)loraHashes.set(m[1].trim(),m[2]);
  }
  const norm=s=>s.split(/[\\/]/).pop().replace(/\.(safetensors|pt)$/i,'').toLowerCase();
  for(const value of native?.activeLoras||[]){
    const [name,strength]=value.split(/\s+@/);
    const key=[...loraHashes.keys()].find(k=>norm(k)===norm(name));
    add('LoRA',name,{strength,hash:loraHashes.get(key)||''});loraHashes.delete(key);
  }
  for(const {name,strength,region} of native?.regions||[])add('LoRA',name,{strength,region});
  if(!native){
    const prompt=parsed.positive||'';
    for(const m of prompt.matchAll(/<lora:([^:<>]+):([^<>]+)>/gi)){
      const key=[...loraHashes.keys()].find(k=>norm(k)===norm(m[1]));
      add('LoRA',m[1],{strength:m[2],hash:loraHashes.get(key)||''});loraHashes.delete(key);
    }
    for(const [name,hash] of loraHashes)add('LoRA',name,{hash});
  }
  const versions=new Map();
  for(const r of civitaiEntries(parsed)){
    const kind=/lora/i.test(r.type)?'LoRA':/checkpoint|model/i.test(r.type)?'モデル':'';
    const version=r.modelVersionId||r.modelVersionID||String(r.air||'').match(/:civitai:\d+@(\d+)$/i)?.[1];
    if(!kind||!['string','number'].includes(typeof version)||!/^[1-9]\d{0,12}$/.test(String(version)))continue;
    const name=typeof (r.modelName||r.name)==='string'?(r.modelName||r.name):'';
    const key=JSON.stringify([kind,norm(name)]);
    if(!versions.has(key))versions.set(key,new Map());
    versions.get(key).set(String(version),{kind,name,version,weight:r.weight});
  }
  for(const group of versions.values()){
    const {kind,name,version}=group.values().next().value;
    const hits=resources.filter(x=>x.kind===kind && (name?norm(x.name)===norm(name):kind==='モデル'));
    if(hits.length===1&&group.size===1&&!hits[0].version)hits[0].version=version;
    else if(!native)for(const item of group.values()){
      const info={version:item.version};
      if(item.kind==='LoRA'&&typeof item.weight==='number')info.strength=String(item.weight);
      add(item.kind,item.name,info);
    }
  }
  // ComfyUI workflow declarations may carry a download URL next to a specific
  // file. Associate it only with a resource already on the selected path.
  const declarations=[];
  if(parsed.workflow && native)try{
    const workflow=JSON.parse(parsed.workflow);
    for(const graph of [workflow,...(workflow.definitions?.subgraphs||[])]){
      for(const node of graph.nodes||[])for(const m of node.properties?.models||[])if(m?.name && m.url)declarations.push(m);
    }
  }catch{}
  for(const item of resources){
    const matching=declarations.filter(m=>norm(m.name)===norm(item.name));
    const urls=[...new Set(matching.map(m=>m.url))];
    if(urls.length===1){
      try{const u=new URL(urls[0]);
        if(u.protocol==='https:' && u.hostname==='huggingface.co')item.ref=u.href;
        if(u.protocol==='https:' && u.hostname==='civitai.com'){
          const id=u.searchParams.get('modelVersionId')||u.pathname.match(/^\/api\/download\/models\/(\d+)/)?.[1];
          if(/^[1-9]\d*$/.test(id||''))item.version=id;
        }
      }catch{}
    }
    if(/^https:\/\/huggingface\.co\//i.test(item.name)||/^[\w.-]+\/[\w.-]+$/.test(item.name)&&!/\.(safetensors|ckpt|bin|pt|gguf)$/i.test(item.name))item.ref=item.name;
  }
  add('Text Encoder',native?.textEncoder||fields.get('text encoder'));
  add('VAE',native?.vae||fields.get('vae'));
  return resources;
}
