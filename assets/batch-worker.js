'use strict';
importScripts('ez/designer_adapters.js','ez/bbox_metadata.js','ez/workflow_adapter.js','ez/parser.js','model-extract.js');
const utf=s=>new TextEncoder().encode(s);
const view=b=>new DataView(b.buffer,b.byteOffset,b.length);
const join=(...parts)=>{
  const bytes=new Uint8Array(parts.reduce((s,p)=>s+p.length,0));
  let i=0;for(const p of parts){bytes.set(p,i);i+=p.length}return bytes;
};
function u32(n,little=false){const b=new Uint8Array(4);view(b).setUint32(0,n,little);return b}
function pngCRC(data){
  let crc=-1;
  for(const v of data){crc^=v;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}
  return ~crc;
}
function pngChunk(tag,payload){
  const chunk=join(utf(tag),payload);
  return join(u32(payload.length),chunk,u32(pngCRC(chunk)));
}
function webpChunk(tag,payload){
  return join(utf(tag),u32(payload.length,true),payload,new Uint8Array(payload.length&1));
}
// Return slices into the original bytes so date edits preserve all other fields.
function ancillary(b,name){
  const type=detectType(b,name),d=view(b),out={type,dates:{},tags:{},chunks:[],icc:[]};
  if(type==='png'){
    for(let i=8;i+12<=b.length;){
      const end=i+8+d.getUint32(i),kind=ascii(b,i+4,4);
      if(end+4>b.length)break;
      if(['tEXt','iTXt','zTXt'].includes(kind))out.chunks.push(b.subarray(i,end+4));
      if(kind==='eXIf'){out.exif=b.subarray(i+8,end);out.crc=[i+4,end]}
      if(kind==='iCCP')out.iccp=b.subarray(i+8,end);
      i=end+4;
    }
  }else if(type==='jpeg'){
    for(let i=2;i+4<=b.length&&b[i]===255&&b[i+1]!==218;){
      const end=i+2+d.getUint16(i+2);if(end<=i+3||end>b.length)break;
      if(b[i+1]===225&&ascii(b,i+4,6)==='Exif\0\0')out.exif=b.subarray(i+10,end);
      if(b[i+1]===226&&ascii(b,i+4,12)==='ICC_PROFILE\0')out.icc.push(b.subarray(i+18,end));
      i=end;
    }
  }else if(type==='webp'){
    for(let i=12;i+8<=b.length;){
      const n=d.getUint32(i+4,true),kind=ascii(b,i,4),p=b.subarray(i+8,i+8+n);
      if(kind==='EXIF')out.exif=ascii(p,0,6)==='Exif\0\0'?p.subarray(6):p;
      if(kind==='ICCP')out.icc.push(p);
      i+=8+n+(n&1);
    }
  }
  const t=type==='tiff'?b:out.exif;
  if(!t||t.length<8)return out;
  const v=view(t),le=t[0]===73,r=i=>v.getUint32(i,le);
  if(v.getUint16(2,le)!==42)return out;
  function scan(pos,sub){
    if(pos<8||pos+2>t.length)return;
    const count=v.getUint16(pos,le);
    for(let i=pos+2;i+12<=Math.min(t.length,pos+2+count*12);i+=12){
      const tag=v.getUint16(i,le),kind=v.getUint16(i+2,le),len=r(i+4),at=r(i+8);
      if(tag===34665&&!sub)scan(at,true);
      if(tag===274&&kind===3&&len===1)out.orientation=()=>v.setUint16(i+8,1,le);
      if(tag===34675&&at+len<=t.length)out.icc.push(t.subarray(at,at+len));
      if((tag===36867||tag===36868)&&kind===2&&len===20&&at+20<=t.length){
        const key=tag===36867?'taken':'digitized';
        out.tags[key]=t.subarray(at,at+19);out.dates[key]=ascii(t,at,19);
      }
    }
  }
  scan(r(4),false);return out;
}
async function zipBytes(bytes,encode){
  const stream=encode?new CompressionStream('deflate'):new DecompressionStream('deflate');
  const reader=new Blob([bytes]).stream().pipeThrough(stream).getReader(),parts=[];
  let total=0;
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    if((total+=value.length)>16777216){await reader.cancel();throw Error('ICC profile too large')}
    parts.push(value);
  }
  return join(...parts);
}
async function profile(a){
  if(!a.iccp)return a.icc.length?join(...a.icc):null;
  const pos=a.iccp.indexOf(0);
  if(pos<0||a.iccp[pos+1]!==0)throw Error('Invalid ICC');
  return zipBytes(a.iccp.subarray(pos+2),false);
}
function sizes(w,h,o){
  if(!o.resize)return [w,h];
  const round=n=>Math.max(1,Math.round(n)),cap=o.reduce?1:Infinity;
  if(o.mode==='percent'||o.mode==='long'){
    const scale=Math.min(cap,o.mode==='long'?o.width/Math.max(w,h):o.percent/100);
    return [round(w*scale),round(h*scale)];
  }
  const f=o.mode==='print'?o.dpi/25.4:1,x=o.width*f/w,y=o.height*f/h;
  const k=Math.min(x,y,cap);
  return [round(w*(o.aspect?k:Math.min(cap,x))),round(h*(o.aspect?k:Math.min(cap,y)))];
}
function jpegPart(marker,part){
  const n=part.length+2;if(n>65535)throw Error('JPEG segment too large');
  return join([255,marker,n>>8,n&255],part);
}
function writeJpeg(b,meta,exif,icc){
  const parts=[b.subarray(0,2)];
  for(let i=0;i<meta.length;i+=64000)parts.push(jpegPart(254,join(utf('EZPB1:'),meta.subarray(i,i+64000))));
  if(exif)parts.push(jpegPart(225,join(utf('Exif\0\0'),exif)));
  if(icc)for(let i=0;i<icc.length;i+=65519)parts.push(jpegPart(226,join(utf('ICC_PROFILE\0'),[1+i/65519,Math.ceil(icc.length/65519)],icc.subarray(i,i+65519))));
  // WebView2 may add an sRGB APP2. Duplicate ICC sequences are invalid.
  let start=2;
  for(let pos=2;pos+4<=b.length&&b[pos]===255&&b[pos+1]!==218;){
    const end=pos+2+view(b).getUint16(pos+2);
    if(end<=pos+3||end>b.length)break;
    if(b[pos+1]===226&&ascii(b,pos+4,12)==='ICC_PROFILE\0'){
      parts.push(b.subarray(start,pos));start=end;
    }
    pos=end;
  }
  return join(...parts,b.subarray(start));
}
function writeWebp(b,meta,exif,icc,w,h){
  const ext=ascii(b,12,4)==='VP8X',header=ext?b.slice(20,30):new Uint8Array(10);
  header[0]=(header[0]&16)|(icc?32:0)|(exif?8:0);
  if(!ext&&ascii(b,12,4)==='VP8L'&&(b[24]&16))header[0]|=16;
  header.set(u32(w-1,true).subarray(0,3),4);header.set(u32(h-1,true).subarray(0,3),7);
  const raster=[];
  for(let pos=ext?30:12;pos+8<=b.length;){
    const len=view(b).getUint32(pos+4,true),end=pos+8+len+(len&1);
    if(ascii(b,pos,4)!=='ICCP')raster.push(b.subarray(pos,end));
    pos=end;
  }
  const body=join(utf('WEBP'),webpChunk('VP8X',header),icc?webpChunk('ICCP',icc):[],...raster,
    exif?webpChunk('EXIF',exif):[],meta.length?webpChunk('EZMD',meta):[]);
  return join(utf('RIFF'),u32(body.length,true),body);
}
function writeBmp(ctx,w,h,meta){
  const stride=(3*w+3)&~3,len=stride*h,out=new Uint8Array(54+len+(meta.length?meta.length+10:0));
  const v=view(out);out.set([66,77]);
  for(const [p,n] of [[2,out.length],[10,54],[14,40],[18,w],[22,h],[34,len]])v.setUint32(p,n,true);
  v.setUint16(26,1,true);v.setUint16(28,24,true);
  const pixels=ctx.getImageData(0,0,w,h).data;
  for(let y=0,s=0;y<h;y++){
    let p=54+(h-y-1)*stride;
    for(let x=0;x<w;x++,s+=4){out[p++]=pixels[s+2];out[p++]=pixels[s+1];out[p++]=pixels[s]}
  }
  if(meta.length){out.set(meta,54+len);out.set(u32(meta.length,true),out.length-10);out.set(utf('EZPB1:'),out.length-6)}
  return out;
}
function writeTiff(ctx,w,h,meta,icc){
  const pixels=ctx.getImageData(0,0,w,h).data;
  const fields=[[256,4,w],[257,4,h],[258,3,[8,0,8,0,8,0,8,0]],[259,3,1],[262,3,2],[273,4,0],[277,3,4],
    [278,4,h],[279,4,pixels.length],[284,3,1],[338,3,2]];
  if(meta.length)fields.push([270,2,join(utf('EZPB1:'),meta,[0])]);
  if(icc)fields.push([34675,7,icc]);
  fields.sort((a,b)=>a[0]-b[0]);
  const header=new Uint8Array(14+12*fields.length),v=view(header),parts=[header];
  header.set([73,73,42,0,8,0,0,0,fields.length,0]);
  let pos=10,offset=header.length,strip;
  for(const [tag,kind,value] of fields){
    v.setUint16(pos,tag,true);v.setUint16(pos+2,kind,true);
    if(tag===273)strip=pos+8;
    if(typeof value==='number'){
      v.setUint32(pos+4,1,true);v.setUint32(pos+8,value,true);
    }else{
      v.setUint32(pos+4,value.length/(kind===3?2:1),true);v.setUint32(pos+8,offset,true);
      parts.push(value);offset+=value.length;if(offset%2){parts.push([0]);offset++}
    }
    pos+=12;
  }
  v.setUint32(strip,offset,true);return join(...parts,pixels);
}
function generation(m){
  const records=m.records.filter(r=>/^PNG |^(prompt|workflow)$/.test(r.label)&&r.value&&!r.warning)
    .map(({label,value})=>({label,value}));
  if(!records.length){
    if(m.prompt)records.push({label:'PNG prompt',value:m.prompt});
    if(m.workflow)records.push({label:'PNG workflow',value:m.workflow});
    if(m.a1111)records.push({label:'PNG parameters',value:m.a1111});
    if(!records.length&&m.positive)records.push({label:'PNG parameters',value:[m.positive,m.negative&&'Negative prompt: '+m.negative,m.settings].filter(Boolean).join('\n')});
  }
  return records;
}
function base64Of(bytes){
  const r=new FileReaderSync();return r.readAsDataURL(new Blob([bytes])).split(',')[1];
}
async function encode(img,w,h,a,m,o){
  const fmt=o.format;
  if(w>32767||h>32767||w*h>134217728)throw Error('Image too large');
  const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(fmt==='jpg'||fmt==='bmp'){ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h)}
  ctx.imageSmoothingEnabled=o.sampling!=='nearest';ctx.imageSmoothingQuality='high';
  ctx.drawImage(img,0,0,w,h);
  const rec=o.keep?generation(m):[],meta=rec.length?utf(JSON.stringify(rec)):new Uint8Array();
  const exif=o.exif?a.exif:null,icc=o.icc?await profile(a):null;
  if(exif)a.orientation?.();
  if(!o.keep&&exif)throw Error('Disable Exif when removing generation data');
  let out;
  if(fmt==='bmp')out=writeBmp(ctx,w,h,meta);
  else if(fmt==='tif')out=writeTiff(ctx,w,h,meta,icc);
  else{
    const mime='image/'+(fmt==='jpg'?'jpeg':fmt);
    const blob=await canvas.convertToBlob({type:mime,quality:o.quality/100});
    if(blob.type!==mime)throw Error('Encoder unavailable');
    const raw=new Uint8Array(await blob.arrayBuffer());
    if(fmt==='png'){
      const chunks=[];
      if(icc)chunks.push(pngChunk('iCCP',join(utf('ICC\0\0'),await zipBytes(icc,true))));
      if(exif)chunks.push(pngChunk('eXIf',exif));
      if(o.keep&&a.chunks.length)chunks.push(...a.chunks);
      else for(const r of rec)chunks.push(pngChunk('tEXt',utf(r.label.replace(/^PNG /,'')+'\0'+r.value)));
      let pos=33;
      const parts=[raw.subarray(0,33),...chunks];
      while(pos+12<=raw.length){
        const type=ascii(raw,pos+4,4),end=pos+12+view(raw).getUint32(pos);
        if(type==='IDAT')break;
        if(type!=='iCCP'&&(!icc||!['sRGB','cHRM','gAMA'].includes(type)))parts.push(raw.subarray(pos,end));
        pos=end;
      }
      out=join(...parts,raw.subarray(pos));
    }else if(fmt==='jpg')out=writeJpeg(raw,meta,exif,icc);
    else out=writeWebp(raw,meta,exif,icc,w,h);
  }
  const check=await createImageBitmap(new Blob([out])).catch(()=>null);
  if(check){const same=check.width===w&&check.height===h;check.close();if(!same)throw Error('Output dimensions changed')}
  else if(fmt!=='tif')throw Error('Cannot decode output');
  if(icc&&fmt!=='bmp'){
    const copy=await profile(ancillary(out,'out.'+fmt));
    if(copy?.length!==icc.length||!icc.every((v,i)=>copy[i]===v))throw Error('ICC profile mismatch');
  }
  if(rec.length){
    const back=parseMetadata(out,{name:'out.'+fmt});
    for(const k of ['positive','negative','settings','workflow','prompt']){
      if(m[k]&&m[k]!==back[k])throw Error('Metadata mismatch: '+k);
    }
  }
  const extra={};
  if(o.sidecar&&o.keep)Object.assign(extra,{positive:m.positive,negative:m.negative,settings:m.settings,records:rec});
  if(exif&&(o.sidecar||fmt==='tif'||fmt==='bmp'))extra.exifBase64=base64Of(exif);
  if(icc&&(o.sidecar||fmt==='bmp'))extra.iccBase64=base64Of(icc);
  return {image:base64Of(out),sidecar:Object.keys(extra).length?JSON.stringify(extra,null,2):null,w,h};
}
async function load(url){
  const r=await fetch(url);if(!r.ok)throw Error('Cannot read source');return new Uint8Array(await r.arrayBuffer());
}
async function processItem({url,name,op,options:o}){
  const bytes=await load(url+'?metadata'),a=ancillary(bytes,name);
  if(op==='dates')return a.dates;
  if(op==='exif'){
    const tag=a.tags[o.field];if(!tag)throw Error('No matching Exif date');
    tag.set(utf(o.date));
    if(a.crc){const [start,end]=a.crc;bytes.set(u32(pngCRC(bytes.subarray(start,end))),end)}
    return {image:base64Of(bytes)};
  }
  const m=op==='encode'&&!o.keep?{}:parseMetadata(bytes,{name});
  if(op==='encode'&&m.records?.some(r=>r.warning))throw Error('Metadata exceeds decode limits');
  const basic=op==='encode'?{}:{model:resourceItems(m).find(r=>r.kind==='モデル')?.name||'',seed:m.settings?.match(/(?:^|[,\r\n])\s*Seed:\s*([+-]?\d+)/i)?.[1]||'',
    positive:m.positive,negative:m.negative,settings:m.settings,dates:a.dates};
  if(op==='prompt')return basic;
  const indirect=!['png','jpeg','webp','avif','bmp'].includes(a.type)&&!/\.(gif|ico)$/i.test(name);
  const img=await createImageBitmap(new Blob([indirect?await load(url):bytes]),{colorSpaceConversion:o?.icc?'none':'default'});
  try{
    if(op==='inspect')return {...basic,width:img.width,height:img.height};
    return await encode(img,...sizes(img.width,img.height,o),a,m,o);
  }finally{img.close()}
}
self.onmessage=async e=>{
  try{self.postMessage(await processItem(e.data))}
  catch(error){self.postMessage({error:error.message})}
};
