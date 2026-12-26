// node --test scripts/generation.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = file => fs.readFileSync(path.join(__dirname,'../assets',file),'utf8');

function worker() {
  let reply,bytes;
  const ctx = vm.createContext({
    Blob,TextDecoder,URL,self:{postMessage:r=>{reply=r}},
    fetch:async()=>({ok:true,arrayBuffer:async()=>bytes}),
    importScripts(...files){for(const f of files)vm.runInContext(source(f),ctx,{filename:f})}
  });
  vm.runInContext(source('metadata.js'),ctx,{filename:'metadata.js'});
  return async (parameters,options={})=>{
    const value=Buffer.from('parameters\0'+parameters);
    const chunk=Buffer.alloc(12+value.length);
    chunk.writeUInt32BE(value.length);chunk.write('tEXt',4);value.copy(chunk,8);
    bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk]);
    reply=null;
    await ctx.self.onmessage({data:{url:'fixture',name:'test.png',...options}});
    assert.ok(reply&&!reply.error,reply?.error);
    return reply;
  };
}

test('catalog UI has localization at script evaluation time',()=>{
  const files=Array.from(source('index.html').matchAll(/<script src="([^"]+)"/g),m=>m[1]);
  const catalog=files.indexOf('catalog-ui.js');
  assert.ok(catalog>=0);
  assert.ok(files.slice(0,catalog).some(f=>/^const loc=/m.test(source(f))));
  // All scripts share the same lexical environment in WebView2.
  new vm.Script(files.map(source).join('\n;\n'));
});

test('long parameters preserve the last settings and cannot bypass the catalog size limit',async()=>{
  const read=worker();
  const text='a'.repeat(280000)+' tail marker';
  const saved=text+'\nNegative prompt: low contrast\nSteps: 20, Seed: 18446744073709551615, Model: Sky';
  const meta=await read(saved);
  assert.equal(meta.positive.length,text.length);
  assert.ok(meta.positive.endsWith('tail marker'));
  assert.equal(meta.negative,'low contrast');
  assert.match(meta.settings,/Seed: 18446744073709551615/);
  assert.equal((await read(saved,{compact:'prompts'})).oversize,true);
  const small=await read(saved,{compact:'settings'});
  assert.deepEqual(Object.keys(small.record),['settings']);
  assert.equal(small.record.settings.Seed,'18446744073709551615');
  assert.equal(small.record.settings.Model,'Sky');
  const lookup=await read(saved,{lookup:{scope:'positive',words:['tail marker']}});
  assert.deepEqual(Object.keys(lookup),['snippet']);
  assert.ok(lookup.snippet.endsWith('tail marker')&&lookup.snippet.length<140);
});

test('catalog limit counts UTF-8 bytes, not characters; excludes workflow data',async()=>{
  const read=worker();
  const settings='\nSteps: 10, Seed: 0007';
  assert.equal((await read('雪'.repeat(90000)+settings,{compact:'prompts'})).oversize,true);
  const small=await read('雪'.repeat(80000)+settings,{compact:'prompts'});
  assert.ok(small.length<=256*1024);
  assert.deepEqual(Object.keys(small.record).sort(),['negative','positive','settings']);
  assert.equal(small.record.settings.Seed,'0007');
});

test('search isolates positive/negative fields and preserves exact seed digits',async()=>{
  const read=worker();
  const s='sky, <lora:alpha:0.5>\nNegative prompt: cloud\nSteps: 10, Variation seed: 123, Seed: 0007, Model: Landscape';
  for(const [scope,term,found] of [['positive','cloud',false],['negative','cloud',true],['Seed','7',false],['Seed','0007',true],['Seed','123',false],['Model','landscape',true],['LoRA','alpha',true]]){
    const result=await read(s,{lookup:{scope,words:[term]}});
    assert.equal(Boolean(result.snippet),found,scope+' '+term);
    assert.deepEqual(Object.keys(result),['snippet']);
  }
});