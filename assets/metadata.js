importScripts('ez/designer_adapters.js','ez/bbox_metadata.js','ez/workflow_adapter.js','ez/parser.js','model-extract.js');
self.onmessage=async({data:{url,name,raw}})=>{
  try {
    if(raw){
      const response=await fetch(url+'?camera');if(!response.ok)throw Error();
      const {camera,preview}=await response.json();self.postMessage({camera,rawPreview:preview});return;
    }
    const res=await fetch(url);
    if(!res.ok) throw Error();
    const bytes=new Uint8Array(await res.arrayBuffer());
    const parsed=parseMetadata(bytes,{name});
    const summary={bytes:bytes.length,type:detectType(bytes,name),detected:parsed.detected,
      count:parsed.records.length,comfy:isComfyWorkflow(parsed),a1111:isA1111Metadata(parsed)};
    const {positive,negative,settings,bbox,warnings,provenance,camera}=parsed;
    self.postMessage({positive,negative,settings,bbox,warnings,provenance,camera,summary,resources:resourceItems(parsed)});
  } catch {self.postMessage({error:'生成情報を読み込めませんでした'});}
};
