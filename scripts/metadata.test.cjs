// Run with node --test scripts/metadata.test.cjs. No network or application profile required.
const assert = require('node:assert/strict');
const test = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const source = name => readFileSync(join(__dirname, '../assets', name), 'utf8');
const ctx = vm.createContext({TextDecoder, URL});
for (const file of ['ez/bbox_metadata.js','ez/designer_adapters.js','ez/workflow_adapter.js','ez/parser.js','model-extract.js']) {
  vm.runInContext(source(file), ctx, {filename:file});
}

// Minimal PNG records. The parser reads container chunks without decoding pixels.
function png(...records) {
  const chunks = records.map(([key, value]) => {
    const data = Buffer.from(key+'\0'+value);
    const chunk = Buffer.alloc(12+data.length);
    chunk.writeUInt32BE(data.length);
    chunk.write('tEXt',4);
    data.copy(chunk,8);
    return chunk;
  });
  return ctx.parseMetadata(Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),...chunks]), {name:'test.png'});
}
const text = 'garden, <lora:style_v2:1>\nNegative prompt: blur\n';
const read = settings => png(['parameters',text+settings]);
const ids = parsed => Array.from(ctx.resourceItems(parsed), item=>item.version).filter(Boolean);

test('trusted input skips recovery, unstructured input still recovers',()=>{
  const scan=ctx.addStringScan;
  let count=0;
  ctx.addStringScan=(...args)=>{count++;return scan(...args)};
  try {
    assert.equal(read('Steps: 20, Seed: 0').negative,'blur');
    assert.equal(count,0);
    const p=ctx.parseMetadata(Buffer.from('\0parameters\0'+text+'Steps: 20, Seed: 99\0'),{name:'test.png'});
    assert.match(p.settings,/Seed: 99/);
    assert.equal(count,1);
  } finally {ctx.addStringScan=scan;}
});

test('main seed with no Steps or with split lines, without consuming prompt text',()=>{
  for(const settings of ['Seed: 00042','Steps: 20,\nSeed: 00042','Sampler: Euler\r\nSeed: 00042, Size: 8x8']){
    const p=read(settings);
    assert.equal(p.positive,'garden, <lora:style_v2:1>');
    assert.equal(p.negative,'blur');
    assert.match(p.settings,/\bSeed: 00042/);
  }
  assert.equal(read('Steps: 20, Variation seed: 9').settings,'Steps: 20, Variation seed: 9');
  assert.equal(read('Steps: 20, Seed: -1').settings,'Steps: 20, Seed: -1');
});

test('active sampler stages, linked 64-bit seed and disconnected branch',()=>{
  const graph={
    1:{class_type:'PrimitiveInt',inputs:{value:'large'}},
    2:{class_type:'CLIPTextEncode',inputs:{text:'garden'}},
    3:{class_type:'KSampler',inputs:{positive:['2',0],seed:['1',0]}},
    4:{class_type:'KSamplerAdvanced',inputs:{latent_image:['3',0],noise_seed:0}},
    5:{class_type:'VAEDecode',inputs:{samples:['4',0]}},
    6:{class_type:'SaveImage',inputs:{images:['5',0]}},
    7:{class_type:'KSampler',inputs:{seed:42}},
  };
  const p=png(['prompt',JSON.stringify(graph).replace('"large"','18446744073709551615')]);
  assert.equal(p.positive,'garden');
  assert.match(p.settings,/Seed: 18446744073709551615, Seed \(node 4\): 0/);
  assert.doesNotMatch(p.settings,/42/);
});

test('Civitai arrays, bracketed names, dedicated PNG records, unnamed LoRAs and AIR',()=>{
  const list=[{type:'checkpoint',modelName:'test [XL]',modelVersionId:111},
    {type:'lora',modelName:'style_v2',modelVersionId:222}];
  const raw=JSON.stringify(list,null,2);
  const params='Steps: 2, Seed: 4, Model: test [XL]';
  for(const p of [read(params+'\nCivitai resources: '+raw),png(['parameters',text+params],['civitaiResources',raw])]){
    assert.deepEqual(ids(p),[111,222]);
    assert.equal(p.positive,'garden, <lora:style_v2:1>');
  }
  assert.deepEqual(ids(read(params+', Resources: [{"type":"lora","modelVersionId":7},{"type":"lora","modelVersionId":8}]')),[7,8]);
  assert.deepEqual(ids(read(params+', Resources: [{"type":"lora","air":"urn:air:sdxl:lora:civitai:12@56"}]')),['56']);
  assert.deepEqual(ids(read(params+', Resources: [{bad}]')),[]);
});

test('a cancelled lookup cannot start hashing after the local hint resolves', async()=>{
  const calls=[];
  let finish;
  const window={ezModelCall:async name=>{
    calls.push(name);
    if(name==='localHint')return new Promise(resolve=>{finish=resolve});
    throw Error('Unexpected call');
  }};
  vm.runInNewContext(source('providers.js'),{window,AbortController,AbortSignal,URL,crypto});
  const job=window.ezModels.resolveModel({kind:'LoRA',name:'test'},'models');
  await window.ezModels.keepModels([],'models');
  finish({file:'test.safetensors'});
  await assert.rejects(job,{name:'AbortError'});
  assert.deepEqual(calls,['localHint']);
});
