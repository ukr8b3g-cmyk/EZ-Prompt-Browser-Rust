importScripts('thumb-cache.js');
self.onmessage=async({data:{key,url,force=false,catalog=false}})=>{
  try {
    const hit=force?null:await ThumbCache.get(key).catch(()=>null);
    if(hit) {self.postMessage({...hit,hit:true});return;}
    const response=await fetch(url);
    if(!response.ok)throw Error();
    const bitmap=await createImageBitmap(await response.blob());
    const width=bitmap.width,height=bitmap.height,scale=Math.min(1,288/Math.max(width,height));
    const canvas=new OffscreenCanvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
    const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
    const blob=await canvas.convertToBlob({type:'image/webp',quality:.78});
    const record={key,blob,width,height,time:Date.now()};
    const stored=await ThumbCache.change({record}).catch(e=>{if(force||catalog)throw e;return false;});
    if((force||catalog)&&!stored)throw Error('上限を超えています');
    self.postMessage({...record,hit:false});
  } catch {self.postMessage({error:true,key});}
};
