// CPU-only regression tests for the batch worker. No image files, profile or network needed.
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const env=vm.createContext({self:{},TextEncoder,TextDecoder,Uint8Array,DataView,URL});
function run(file){
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets',file),'utf8'),env,{filename:file});
}
env.importScripts=(...files)=>files.forEach(run);
run('batch-worker.js');
test('resize modes and aspect-ratio guard',()=>{
  const calc=opts=>Array.from(env.sizes(320,200,{resize:true,width:128,height:128,aspect:true,...opts}));
  assert.deepEqual(calc({}),[128,80]);
  assert.deepEqual(calc({aspect:false}),[128,128]);
  assert.deepEqual(calc({mode:'long',width:600,reduce:true}),[320,200]);
  assert.deepEqual(calc({mode:'percent',percent:25}),[80,50]);
  assert.deepEqual(calc({mode:'print',width:25.4,height:25.4,dpi:200}),[200,125]);
});
test('JPEG chunks reassemble a large UTF-8 generation record and replace encoder ICC',()=>{
  const text='朝の風景'.repeat(9000)+'\nNegative prompt: fog\nSteps: 16, Seed: 0007';
  const entries=[{label:'PNG parameters',value:text}];
  const raw=Buffer.concat([Buffer.from([255,216]),env.jpegPart(226,Buffer.from('ICC_PROFILE\0\x01\x01old')),Buffer.from([255,217])]);
  const encoded=env.writeJpeg(raw,Buffer.from(JSON.stringify(entries)),null,Buffer.from('new'));
  assert.equal(env.exportedRecords(encoded)[0].value,text);
  assert.equal(env.ancillary(encoded,'out.jpg').icc.length,1);
  assert.equal(Buffer.from(env.ancillary(encoded,'out.jpg').icc[0]).toString(),'new');
  assert.equal(env.exportedRecords(encoded.subarray(0,99)),undefined);
});
test('TIFF, BMP and WebP preserve generation records, ignoring incomplete trailing data',()=>{
  const ctx={getImageData(){return {data:Uint8Array.of(100,10,8,255)}}};
  const rec=Buffer.from(JSON.stringify([{label:'PNG parameters',value:'blue\nSteps: 2, Seed: 0'}]));
  const webp=Buffer.concat([Buffer.from('RIFF0000WEBP'),env.webpChunk('ICCP',Buffer.from('old')),env.webpChunk('VP8 ',Buffer.alloc(6))]);
  const result=env.writeWebp(webp,rec,null,Buffer.from('new'),1,1);
  assert.equal(env.ancillary(result,'out.webp').icc.length,1);
  for(const bytes of [env.writeTiff(ctx,1,1,rec,null),env.writeBmp(ctx,1,1,rec),result]){
    assert.equal(env.exportedRecords(bytes)[0].value,'blue\nSteps: 2, Seed: 0');
    assert.equal(env.exportedRecords(bytes.subarray(0,15)),undefined);
  }
});
test('PNG chunk lengths and checksums are standard',()=>{
  assert.equal(Buffer.from(env.pngChunk('IEND',[])).toString('hex'),'0000000049454e44ae426082');
});
