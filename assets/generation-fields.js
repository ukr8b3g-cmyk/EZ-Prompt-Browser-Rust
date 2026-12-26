'use strict';
// Shared by the metadata worker and display code so cached and uncached results agree.
function mainPrompt(m){
  if(m.positive)return m.positive;
  const inputs=(m.bbox||[]).flatMap(({layout})=>[
    layout.scene,layout.background,...layout.boxes.flatMap(box=>[box.text,box.external?.text])
  ]).filter(value=>typeof value==='string'&&value.trim());
  return [...new Set(inputs)].join('\n\n');
}
const generationFields=(()=>{
  // Keep weighted terms, escaped delimiters, quoted values and nested JSON intact.
  function parts(text,settings=false){
    const out=[],stack=[],ends={'(':')','[':']','{':'}','<':'>'};
    let start=0,quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(c==='\\'){i++;continue}
      if(c==='"'){quoted=!quoted;continue}
      if(quoted)continue;
      if(ends[c])stack.push(ends[c]);
      else if(stack.length&&c===stack.at(-1))stack.pop();
      else if(!stack.length&&(c===','||c==='\n'||c==='\r')){
        if(settings&&!/^\s*[^:,\r\n]+:/.test(text.slice(i+1)))continue;
        out.push(text.slice(start,i).trim());start=i+1;
      }
    }
    out.push(text.slice(start).trim());
    return out.filter(Boolean);
  }
  function pairs(text){
    const fields=[];
    for(const part of parts(text,true)){
      const at=part.indexOf(':');
      if(at<1)continue;
      const value=part.slice(at+1).trim();
      if(value)fields.push([part.slice(0,at).trim(),value]);
    }
    return fields;
  }
  const fields=['Model','Model hash','LoRA','Sampler','Scheduler','Steps','CFG scale','Size','Seed','VAE','Denoise','Clip skip','positive','negative'];
  function describe(m){
    const positive=mainPrompt(m),negative=m.negative||'',settings=m.settings||'';
    const props=Object.create(null);
    for(const [name,value] of pairs(settings)){
      const k=fields.find(f=>f.toLowerCase()===name.toLowerCase())||
        (/^denoising strength$/i.test(name)?'Denoise':/^schedule type$/i.test(name)?'Scheduler':name);
      props[k]=props[k]?props[k]+'; '+value:value;
    }
    const models=[],loras=[];
    for(const r of m.resources||[]){
      const name=r.name||(r.version?'Civitai #'+r.version:r.hash);
      if(!name)continue;
      if(r.kind==='モデル')models.push(name);
      if(r.kind==='LoRA')loras.push([name,r.strength!=null?'@'+r.strength:'',r.region||''].filter(Boolean).join(' '));
    }
    if(models.length&&!props.Model)props.Model=models.join('; ');
    if(loras.length)props.LoRA=loras.join('; ');
    else if(props['Active LoRA'])props.LoRA=props['Active LoRA'];
    else if(props['Lora hashes'])props.LoRA=props['Lora hashes'];
    return {positive,negative,settings,props};
  }
  function field(m,k){return k==='positive'||k==='negative'||k==='settings'?m[k]:m.props[k]||''}
  function signature(m,keys){
    const values=keys.map(k=>field(m,k));
    return values.every(Boolean)?JSON.stringify(values):null;
  }
    function match(m,scope,words){
      const sources=scope==='any'?[m.positive,m.negative,m.settings,m.props.Model,m.props.LoRA]:
        scope==='prompts'?[m.positive,m.negative]:[field(m,scope)];
      const text=sources.filter(Boolean).join('\n');
      const lower=text.toLowerCase();
      if(scope==='Seed'?lower!==words.join(' '):!words.every(w=>lower.includes(w)))return '';
      const offset=Math.max(0,lower.indexOf(words[0])-35);
      return (offset?'…':'')+text.slice(offset,offset+135)+(text.length>offset+135?'…':'');
    }

  function find(m,scope,words){
    // Do not extract resources, parse parameters, or serialize entire workflows for text searches.
    if(scope==='positive'||scope==='negative'||scope==='prompts'||scope==='settings')
      return match({positive:mainPrompt(m),negative:m.negative||'',settings:m.settings||''},scope,words);
    if(scope!=='Seed'&&!m.resources)m.resources=resourceItems(m);
    return match(describe(m),scope,words);
  }
  return {parts,pairs,fields,describe,field,signature,match,find};
})();
