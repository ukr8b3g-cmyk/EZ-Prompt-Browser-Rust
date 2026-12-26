'use strict';
const formatAliases={jpg:'jpeg',jpe:'jpeg',jfif:'jpeg',apng:'png',tif:'tiff',heif:'heic',j2k:'jp2',jpf:'jp2',pspimage:'psp'};
function formatGroup(name){
  const ext=name.split('.').pop().toLowerCase();
  return rawPattern.test(name)?'raw':Object.hasOwn(formatAliases,ext)?formatAliases[ext]:ext;
}
function formatLabel(ext){
  return ({jpeg:'JPEG / JFIF',png:'PNG / APNG',webp:'WebP',heic:'HEIC / HEIF',jp2:'JPEG 2000',jxl:'JPEG XL'})[ext]||ext.toUpperCase();
}

const statusFields=[
  ['count','File count','ファイル数'],['total','Total size','合計容量'],['name','File name','ファイル名'],
  ['size','File size','ファイル容量'],['date','Modified','更新日時'],['pixels','Dimensions','画像サイズ'],
  ['depth','Bit depth','色深度'],['type','Format','形式'],['zoom','Zoom','表示倍率'],
  ['ratio','Aspect ratio','縦横比'],['seed','Seed','シード'],['model','Model','モデル']
];
const visibleFields={ratio:false,seed:false,model:false,...saved('statusFields',{})};
const statusCells=new Map();
const quantity=new Intl.NumberFormat(language,{maximumFractionDigits:1});
const modifiedDate=new Intl.DateTimeFormat(language,{year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:false});
function byteLabel(n){
  const i=n>=1073741824?3:n>=1048576?2:n>=1024?1:0;
  return quantity.format(n/1024**i)+' '+['B','KB','MB','GB'][i];
}
let noticeTimer,statusPending=false;
function showNotice(text){
  const el=$('notice');clearTimeout(noticeTimer);
  el.textContent=text;el.hidden=!text;
  if(text)noticeTimer=setTimeout(()=>el.hidden=true,3400);
}
function updateStatus(){
  if(statusPending)return;
  statusPending=true;
  queueMicrotask(()=>{
    statusPending=false;
    if(!data)return;
    const row=data.visible[selected],other=entrySelection,focus=row||other;
    const count=!viewing&&batchScope===data.id?batchIndices.size+batchEntries.size:0;
    const values={
      count:viewing?(selected+1)+' / '+data.files.length:data.files.length.toLocaleString(language)+loc(' images',' 枚'),
      total:byteLabel(data.visibleBytes||0)
    };
    if(!viewing&&data.otherCount){
      values.count=(data.files.length+data.otherCount).toLocaleString(language)+loc(' files',' ファイル');
      values.total=byteLabel(data.visibleBytes+data.otherBytes);
    }
    if(count>1){
      let bytes=0,unknown=false;
      const types=new Set();
      function add(r){
        if(!r||r.directory||r.bytes==null){unknown=true;return;}
        bytes+=r.bytes;types.add(r.name.split('.').pop().toUpperCase());
      }
      for(const i of batchIndices)add(data.visible[i]);
      for(const b of $('folderEntries').children)if(batchEntries.has(b.dataset.path))add(b.entry);
      values.name=count.toLocaleString(language)+loc(' selected',' 件選択');
      values.size=unknown?'':byteLabel(bytes);values.type=[...types].join(' · ');
    }else if(focus){
      values.name=focus.name;
      if(focus.bytes!=null)values.size=byteLabel(focus.bytes);
      if(focus.modified!=null)values.date=modifiedDate.format(focus.modified);
      if(!focus.directory)values.type=focus.name.split('.').pop().toUpperCase();
      if(row){
        const dim=$('dim')?.textContent?.match(/(\d+)\s*×\s*(\d+)/);
        if(dim){
          const w=Number(dim[1]),h=Number(dim[2]);
          values.pixels=w+' × '+h;
          let a=w,b=h;while(b)[a,b]=[b,a%b];
          if(a)values.ratio=(w/a)+':'+(h/a);
        }
        if(currentDepth)values.depth=currentDepth+' bit';
        if(viewing&&$('large').dataset.ready===imgURL(selected))values.zoom=Math.round(viewScale($('large'),$('stage'))*100)+'%';
        values.seed=seedCopy;
        values.model=shownResources.find(r=>r.kind==='モデル')?.name?.split(/[\\/]/).pop();
      }
    }
    const tips=[];
    for(const [key,en,ja] of statusFields){
      const el=statusCells.get(key),v=visibleFields[key]!==false&&values[key]||'';
      if(el.textContent!==v)el.textContent=v;
      if(v)tips.push(loc(en,ja)+'  '+v);
    }
    const title=tips.join('\n');
    if($('status').title!==title)$('status').title=title;
  });
}

function organizePreferences(container,groups){
  const rail=document.createElement('nav'),chooser=document.createElement('select');
  rail.id='prefRail';chooser.id='prefSelect';
  rail.ariaLabel=chooser.ariaLabel=loc('Settings category','設定カテゴリー');
  const sections=groups.map(([label,...fields],i)=>{
    const page=document.createElement('section');page.append(...fields);
    const tab=button(label,()=>selectPage(i));tab.type='button';
    rail.append(tab);chooser.add(new Option(label,String(i)));
    return {tab,page};
  });
  function selectPage(index){
    sections.forEach(({tab,page},i)=>{
      tab.setAttribute('aria-pressed',String(i===index));page.hidden=i!==index;
    });
    chooser.selectedIndex=index;container.scrollTop=0;
    put('settingsPage',groups[index][1].querySelector('input,select,button')?.id||String(index));
  }
  chooser.onchange=()=>selectPage(chooser.selectedIndex);
  container.replaceChildren(...sections.map(s=>s.page));
  container.before(rail,chooser);
  const last=saved('settingsPage','');
  selectPage(Math.max(0,groups.findIndex(([,first],i)=>(first.querySelector('input,select,button')?.id||String(i))===last)));
}

function setupInspector(details,status){
  const bar=$('status'),menu=$('statusMenu');
  for(const [key,en,ja] of statusFields){
    const cell=document.createElement('span');cell.dataset.fieldName=key;statusCells.set(key,cell);bar.append(cell);
    for(const parent of [status,menu]){
      const label=document.createElement('label'),input=document.createElement('input');
      input.type='checkbox';input.dataset.statusKey=key;input.checked=visibleFields[key]!==false;
      input.onchange=()=>{
        for(const other of document.querySelectorAll('[data-status-key="'+key+'"]'))other.checked=input.checked;
        visibleFields[key]=input.checked;put('statusFields',visibleFields);updateStatus();
      };
      label.append(input,loc(en,ja));parent.append(label);
    }
  }
  bar.oncontextmenu=e=>{
    e.preventDefault();menu.showPopover();
    menu.style.left=Math.max(3,Math.min(innerWidth-menu.offsetWidth-4,e.clientX))+'px';
    menu.style.top=Math.max(3,e.clientY-menu.offsetHeight-6)+'px';
  };
  bar.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();bar.dispatchEvent(new MouseEvent('contextmenu',{clientX:8,clientY:innerHeight-26}));}};
  const hist=$('histogram');
  hist.querySelector('summary').textContent=actionLabel('histogram');
  hist.open=saved('histOpen',true);
  hist.ontoggle=()=>{put('histOpen',hist.open);scheduleHistogram()};
  for(const [c,en,ja] of [['R','Red','赤'],['G','Green','緑'],['B','Blue','青'],['L','Luminance','輝度']]){
    const b=button(c,()=>{channels[c]=!channels[c];put('histChannels',channels);b.setAttribute('aria-pressed',String(channels[c]));paintHistogram();},loc(en,ja));
    b.setAttribute('aria-pressed',String(channels[c]));b.setAttribute('aria-label',loc(en,ja));b.dataset.channel=c;
    $('histChannels').append(b);
  }
  for(const id of ['histogram','navigator']){
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';input.id=id+'Enabled';input.checked=inspectorEnabled(id);input.onchange=()=>toggleInspector(id);
    label.append(input,id==='histogram'?loc('Show histogram below preview','プレビューの下にヒストグラムを表示'):loc('Show navigator when zoomed in','拡大時にナビゲーターを表示'));
    details.append(label);
  }
  hist.hidden=!inspectorEnabled('histogram');
  $('navSlider').ariaLabel=loc('Zoom','表示倍率');
  $('navMap').title=loc('Drag to pan','ドラッグで表示範囲を移動');
  $('navMinus').ariaLabel=actionLabel('out');$('navPlus').ariaLabel=actionLabel('in');
}

const inspectorPrefs={histogram:saved('showHistogram',true),navigator:saved('showNavigator',true)};
function inspectorEnabled(id){return inspectorPrefs[id];}
function toggleInspector(id){
  const on=inspectorPrefs[id]=!inspectorPrefs[id];
  $(id+'Enabled').checked=on;
  if(id==='histogram'){
    put('showHistogram',on);$('histogram').hidden=!on;
    if(on){$('histogram').open=true;if(!propVisible)$('props').click();}
    scheduleHistogram();
  }else{put('showNavigator',on);$('navigator').hidden=!on;sizeImage();}
}

const channels={R:true,G:true,B:true,L:true,...saved('histChannels',{})};
const histCache=new Map();
let histTimer,histWorker,histKey,histData,histIdle,histSource;
function scheduleHistogram(){
  const row=data?.visible[selected];
  const key=row&&inspectorEnabled('histogram')&&$('histogram').open&&propVisible&&!full&&!document.hidden?rowStat(row).key:null;
  if(key===histKey&&(!key||histData||histSource===data.sourceId))return;
  histSource=data?.sourceId;
  clearTimeout(histTimer);
  histKey=key;
  if(histWorker?.busy){histWorker.terminate();histWorker=null;}
  histData=histCache.get(key);
  paintHistogram(key?loc('Reading…','読み込み中…'):'');
  if(!key||histData)return;
  const url=imgURL(selected);
  histTimer=setTimeout(()=>{
    clearTimeout(histIdle);
    const worker=histWorker??=new Worker('histogram.js');
    worker.busy=true;
    const finish=result=>{
      if(histWorker!==worker||histKey!==key)return;
      worker.busy=false;
      if(result){
        if(histCache.size>=48)histCache.delete(histCache.keys().next().value);
        histCache.set(key,result);histData=result;
      }
      paintHistogram(loc('Unavailable','表示できません'));
      histIdle=setTimeout(()=>{worker.terminate();if(worker===histWorker)histWorker=null;},3000);
    };
    worker.onmessage=e=>finish(e.data);worker.onerror=()=>finish(null);
    worker.postMessage(url);
  },350);
}
document.addEventListener('visibilitychange',scheduleHistogram);
function paintHistogram(message=''){
  const canvas=$('histPlot').querySelector('canvas'),ctx=canvas.getContext('2d');
  ctx.clearRect(0,0,256,64);
  $('histPlot').querySelector('span').textContent=histData?'':message;
  if(!histData)return;
  const palette={R:'#ff705e',G:'#60de98',B:'#649fff',L:'#f2f4f6'};
  const enabled=Object.keys(palette).filter(c=>channels[c]);
  const max=Math.max(1,...enabled.map(c=>Math.max(...histData[c])));
  for(const c of enabled){
    ctx.beginPath();ctx.moveTo(0,64);
    histData[c].forEach((value,x)=>ctx.lineTo(x+.5,63.5-62*value/max));
    ctx.lineTo(256,64);ctx.strokeStyle=palette[c];ctx.stroke();
    ctx.globalAlpha=.21;ctx.fillStyle=palette[c];ctx.fill();ctx.globalAlpha=1;
  }
}

// Reuse the full-resolution image already decoded by View; no second image load.
let navSource=null,navDrag=null;
function updateNavigator(img,stage,scale,w,h){
  const box=$('navigator'),map=$('navMap'),sw=stage.clientWidth,sh=stage.clientHeight;
  const ready=viewing&&img.dataset.ready===activeImage;
  const zoom=statusCells.get('zoom'),label=Math.round(scale*100)+'%';
  if(ready&&visibleFields.zoom!==false&&zoom.textContent!==label)zoom.textContent=label;
  box.hidden=!ready||!inspectorEnabled('navigator')||(w<=sw+.5&&h<=sh+.5);
  if(box.hidden)return;
  const canvas=map.querySelector('canvas');
  const k=Math.min(160/w,110/h);
  const cw=Math.max(1,Math.round(w*k)),ch=Math.max(1,Math.round(h*k));
  if(navSource!==activeImage||canvas.width!==cw||canvas.height!==ch){
    navSource=activeImage;canvas.width=cw;canvas.height=ch;canvas.getContext('2d').drawImage(img,0,0,cw,ch);
  }
  const rect=$('navRect');
  rect.style.width=Math.min(1,sw/w)*100+'%';rect.style.height=Math.min(1,sh/h)*100+'%';
  rect.style.left=Math.max(0,((w-sw)/2-panX)/w)*100+'%';
  rect.style.top=Math.max(0,((h-sh)/2-panY)/h)*100+'%';
  if($('navPercent').textContent!==label)$('navPercent').textContent=label;
  $('navSlider').value=Math.log2(scale);
}
function panNavigator(e){
  const map=$('navMap').getBoundingClientRect(),img=$('large'),scale=viewScale(img,$('stage'));
  panX=(.5-(e.clientX-map.left-navDrag.x)/map.width)*img.naturalWidth*scale;
  panY=(.5-(e.clientY-map.top-navDrag.y)/map.height)*img.naturalHeight*scale;
  sizeImage();
}
$('navigator').addEventListener('pointerdown',e=>e.stopPropagation());
$('navMap').onpointerdown=e=>{
  if(e.button!==0)return;
  e.preventDefault();$('navMap').setPointerCapture(e.pointerId);
  const r=$('navRect').getBoundingClientRect();
  navDrag=e.target===$('navRect')?{x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2}:{x:0,y:0};
  panNavigator(e);
};
$('navMap').onpointermove=e=>{if(navDrag)panNavigator(e)};
$('navMap').onlostpointercapture=()=>navDrag=null;
$('navSlider').oninput=e=>{manualZoom=Math.max(.02,2**Number(e.target.value));quickZoomReturn=null;sizeImage();};
$('navMinus').onclick=()=>zoomImage('out');$('navPlus').onclick=()=>zoomImage('in');
$('navigator').addEventListener('wheel',e=>{
  e.stopPropagation();e.preventDefault();if(e.deltaY)zoomImage(e.deltaY<0?'in':'out');
},{passive:false});
