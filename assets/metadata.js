importScripts('ez/designer_adapters.js','ez/bbox_metadata.js','ez/workflow_adapter.js','ez/parser.js','model-extract.js','generation-fields.js');
// Report original bits per pixel only where the source describes it.
function imageDepth(bytes,type,name){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<26)return;
  if(/\.tga$/i.test(name))return bytes[16];
  if(/\.ico$/i.test(name))return v.getUint16(12,true)||undefined;
  if(type==='png')return bytes[24]*({0:1,2:3,3:1,4:2,6:4})[bytes[25]];
  if(bytes[0]===66&&bytes[1]===77&&bytes.length>=30)return v.getUint16(28,true);
  if(bytes[0]===71&&bytes[1]===73&&bytes[2]===70&&(bytes[10]&128))return (bytes[10]&7)+1;
  if(type==='jpeg'){
    for(let i=2;i+10<bytes.length&&bytes[i]===255;){
      const m=bytes[i+1],n=v.getUint16(i+2);
      if(m===218||n<2)break;
      if(m>=192&&m<=207&&![196,200,204].includes(m))return bytes[i+4]*bytes[i+9];
      i+=n+2;
    }
  }
  if(type==='webp'){
    const tag=ascii(bytes,12,4);
    if(tag==='VP8X')return (bytes[20]&16)?32:24;
    if(tag==='VP8L')return (bytes[24]&16)?32:24;
    if(tag==='VP8 ')return 24;
  }
  if(/\.tiff?$/i.test(name)){
    const little=bytes[0]===73,at=v.getUint32(4,little);
    if(at+2>bytes.length)return;
    const count=v.getUint16(at,little);
    for(let i=0;i<count;i++){
      const pos=at+2+i*12;
      if(pos+12>bytes.length)break;
      if(v.getUint16(pos,little)!==258||v.getUint16(pos+2,little)!==3)continue;
      const n=v.getUint32(pos+4,little),start=n<=2?pos+8:v.getUint32(pos+8,little);
      if(n>32||start+n*2>bytes.length)return;
      let sum=0;for(let j=0;j<n;j++)sum+=v.getUint16(start+j*2,little);
      return sum;
    }
  }
}
self.onmessage=async({data:{url,name,raw,lookup,compact}})=>{
  try {
    if(raw){
      const response=await fetch(url+'?camera');if(!response.ok)throw Error();
      const {camera,preview}=await response.json();self.postMessage({camera,rawPreview:preview});return;
    }
    const res=await fetch(/\.(tiff?|tga|heic|heif|jp2|jpf|j2k|jxl)$/i.test(name)?url+'?metadata':url,{cache:'no-store'});
    if(!res.ok) throw Error();
    const bytes=new Uint8Array(await res.arrayBuffer());
    const type=detectType(bytes,name),depth=imageDepth(bytes,type,name);
    if(/\.tiff?$/i.test(name)){
      const records=[];cameraTags(bytes,records);
      if(!exportedRecords(bytes)){self.postMessage({depth,camera:records.camera});return;}
    }
    if(/\.(tga|ico|jp2|jpf|j2k|jxl)$/i.test(name)){self.postMessage({depth});return;}
    const parsed=parseMetadata(bytes,{name});
    if(lookup){
      self.postMessage({snippet:generationFields.find(parsed,lookup.scope,lookup.words)});return;
    }
    if(compact){
      const result=generationFields.describe({...parsed,resources:resourceItems(parsed)});
      // Only allow named settings. Never copy arbitrary metadata records or workflow JSON into the catalog.
      const settings=Object.create(null);
      for(const key of generationFields.fields){
        if(key==='positive'||key==='negative')continue;
        if(result.props[key])settings[key]=result.props[key];
      }
      const record={settings};
      if(compact==='prompts'){record.positive=result.positive;record.negative=result.negative}
      const length=new Blob([JSON.stringify(record)]).size;
      self.postMessage(length>262144?{oversize:true}:{record,length});return;
    }
    const summary={bytes:bytes.length,type,detected:parsed.detected,
      count:parsed.records.length,comfy:isComfyWorkflow(parsed),a1111:isA1111Metadata(parsed)};
    const {positive,negative,settings,bbox,warnings,provenance,camera}=parsed;
    self.postMessage({depth,positive,negative,settings,bbox,warnings,provenance,camera,summary,resources:resourceItems(parsed)});
  } catch {self.postMessage({error:'生成情報を読み込めませんでした'});}
};
