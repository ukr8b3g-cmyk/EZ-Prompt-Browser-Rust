function resourceItems(parsed){
  const raw=parsed.settings||'', native=parsed.resourceFields;
  const fields=new Map();
  for(const match of raw.matchAll(/(?:^|,\s*)(Model hash|Model|Lora hashes|Text Encoder|VAE):\s*("(?:\\.|[^"])*"|[^,\n]*)/gi))fields.set(match[1].toLowerCase(),match[2].replace(/^"|"$/g,'').trim());
  const resources=[];
  function add(kind,name,values={}){
    if(!name && !values.hash && !values.version)return;
    const item={kind,name:String(name||''),...values};
    if(!resources.some(r=>r.kind===kind&&r.name===item.name&&r.region===item.region&&r.strength===item.strength))resources.push(item);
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
  const civ=/(?:Civitai resources|Resources):\s*(\[[^\]\n]{1,32768}\])/i.exec(raw);
  if(civ)try{
    for(const r of JSON.parse(civ[1])){
      const kind=/lora/i.test(r.type)?'LoRA':/checkpoint|model/i.test(r.type)?'モデル':'';
      const version=r.modelVersionId||r.modelVersionID||String(r.air||'').match(/:civitai:\d+@(\d+)$/i)?.[1];
      if(!kind||!/^[1-9]\d*$/.test(version))continue;
      const hits=resources.filter(x=>x.kind===kind && ((r.modelName||r.name)?norm(x.name)===norm(r.modelName||r.name):kind==='モデル'));
      if(hits.length===1)hits[0].version=version;
      else if(!native)add(kind,r.modelName||r.name||'',{version});
    }
  }catch{}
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
