'use strict';
self.onmessage=async({data:url})=>{
  let img;
  try{
    const response=await fetch(url);
    if(!response.ok)throw Error();
    img=await createImageBitmap(await response.blob());
    const bins={R:new Uint32Array(256),G:new Uint32Array(256),B:new Uint32Array(256),L:new Uint32Array(256)};
    const canvas=new OffscreenCanvas(img.width,Math.min(img.height,128));
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    for(let y=0;y<img.height;y+=canvas.height){
      const h=Math.min(canvas.height,img.height-y);
      ctx.clearRect(0,0,img.width,h);
      ctx.drawImage(img,0,y,img.width,h,0,0,img.width,h);
      const p=ctx.getImageData(0,0,img.width,h).data;
      for(let i=0;i<p.length;i+=4){
        if(!p[i+3])continue;
        const r=p[i],g=p[i+1],b=p[i+2];
        bins.R[r]++;bins.G[g]++;bins.B[b]++;bins.L[Math.round(.2126*r+.7152*g+.0722*b)]++;
      }
    }
    self.postMessage(bins);
  }catch{self.postMessage(null);}
  finally{img?.close();}
};