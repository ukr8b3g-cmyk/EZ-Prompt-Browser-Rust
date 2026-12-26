// Run with node --test scripts/inspector.test.cjs. No disk images or WebView required.
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

function worker(name, globals={}) {
  const ctx = vm.createContext({self:{}, importScripts(){}, ...globals});
  vm.runInContext(readFileSync(join(__dirname,'../assets',name),'utf8'),ctx,{filename:name});
  return ctx;
}

test('status shows source depth, including TIFF samples, without assuming preview RGBA',()=>{
  const {imageDepth} = worker('metadata.js');
  const png = Buffer.alloc(26);
  png[24]=8;png[25]=2;
  assert.equal(imageDepth(png,'png','sky.png'),24);
  png[24]=16;png[25]=6;
  assert.equal(imageDepth(png,'png','sky.apng'),64);
  const jpeg=Buffer.alloc(32);
  jpeg.set([255,216,255,224,0,4,0,0,255,192,0,17,8,0,1,0,1,3]);
  assert.equal(imageDepth(jpeg,'jpeg','test.jfif'),24);
  const tiff = Buffer.alloc(32);
  tiff.set([73,73,42,0,8,0,0,0,1,0,2,1,3,0,3,0,0,0,26,0,0,0,0,0,0,0,8,0,8,0,8,0]);
  assert.equal(imageDepth(tiff,'tiff','test.tif'),24);
  assert.equal(imageDepth(tiff.subarray(0,29),'tiff','broken.tiff'),undefined);
});

test('histogram counts partial strips, skips transparent pixels and releases the bitmap',async()=>{
  let pixels,closed=false,bins;
  const bitmap={width:1,height:129,close(){closed=true}};
  const ctx=worker('histogram.js',{
    fetch:async()=>({ok:true,blob:async()=>({})}),
    createImageBitmap:async()=>bitmap,
    OffscreenCanvas:class {
      constructor(w,h){this.height=h}
      getContext(){return this}
      clearRect(){}
      drawImage(img,x,y,w,h){
        pixels=new Uint8ClampedArray(h*4);
        pixels.set(y?[0,255,0,128]:[255,0,0,255]);
      }
      getImageData(){return {data:pixels}}
    }
  });
  ctx.self.postMessage=result=>{bins=result};
  await ctx.self.onmessage({data:'test'});
  assert.ok(closed);
  assert.equal(bins.R[255],1);
  assert.equal(bins.G[255],1);
  assert.equal(bins.B[0],2);
  assert.equal(bins.L[54],1);
  assert.equal(bins.L[182],1);
});
