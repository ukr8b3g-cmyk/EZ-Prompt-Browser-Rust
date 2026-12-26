'use strict';
// Only an explicit batch operation starts a worker. Hold the original listing ID throughout.
function batchContext(){
  return {id:data.sourceId,rows:commandRows().map(r=>({...r,path:data.dir.replace(/[\\/]$/,'')+'\\'+r.name}))};
}
function workNode(parent,tag,text,cls){
  const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;
  parent.append(el);return el;
}
function workDialog(id,title){
  const d=workNode(document.body,'dialog',null,'workDialog');d.id=id;
  const top=workNode(d,'div',null,'workTop');workNode(top,'h2',title);
  const close=button(loc('Close','閉じる'),()=>d.close());top.append(close);
  const body=workNode(d,'div',null,'workBody'),bottom=workNode(d,'div',null,'workBottom');
  const status=workNode(bottom,'div');status.setAttribute('role','status');
  d.addEventListener('close',()=>d.remove(),{once:true});
  d.showModal();
  return {d,body,close,bottom,status};
}
function workField(parent,label,id,kind,value,choices){
  const wrap=workNode(parent,'label',null,'workField');
  const el=document.createElement(choices?'select':kind==='textarea'?'textarea':'input');el.id=id;
  if(choices){for(const [key,text] of choices)el.add(new Option(text,key));}
  else if(kind!=='textarea')el.type=kind;
  if(kind==='checkbox'){el.checked=value;wrap.append(el,label)}
  else{el.value=value;wrap.append(label,el)}
  return el;
}
function workRow(parent){return workNode(parent,'div',null,'workRow')}
function workGroup(parent,label){const f=workNode(parent,'fieldset');workNode(f,'legend',label);return f}
function workSelect(parent,label,id,choices,value=choices[0][0]){return workField(parent,label,id,'select',value,choices)}
function workAction(parent,label,fn,id){
  const b=button(label,fn);b.type='button';if(id)b.id=id;parent.append(b);return b;
}
function workError(e){
  const message=e.message||String(e);
  if(language==='ja'){
    const labels={
      'Source changed since preview':'プレビュー後に元ファイルが変更されました。もう一度確認してください。',
      'Select an existing destination folder':'既存のフォルダーを指定してください。',
      'Invalid folder name':'サブフォルダー名を確認してください。',
      'Invalid output directory':'出力先のフォルダーを確認してください。',
      'Invalid output name':'出力するファイル名を確認してください。',
      'No matching Exif date':'選んだExif日時が記録されていません。',
      'Cannot read source':'元画像を読み込めません。',
      'Image too large':'指定した画像サイズが大きすぎます。',
      'Cannot decode output':'変換した画像を確認できません。',
      'ICC profile mismatch':'ICCプロファイルが一致しないため保存しませんでした。',
      'Metadata exceeds decode limits':'生成情報が読み取り上限を超えています。',
      'Folder changed':'フォルダーが変更されました。',
      'Selection changed':'選択が変わりました。もう一度お試しください。'
    };
    if(Object.hasOwn(labels,message))return labels[message];
    if(message.startsWith('Metadata mismatch:'))return '生成情報が一致しないため保存しませんでした。'+message.slice(18);
  }
  return localError(message);
}
function batchReader(){
  const w=new Worker('batch-worker.js');
  return {
    read:(ctx,row,op,options)=>new Promise((resolve,reject)=>{
      w.onerror=e=>reject(Error(e.message));
      w.onmessage=({data:r})=>r.error?reject(Error(r.error)):resolve(r);
      w.postMessage({url:'/image/'+ctx.id+'/'+row.index,name:row.name,op,options});
    }),
    end:()=>w.terminate()
  };
}
function destinationFields(body,base,defaultChild=''){
  const box=workGroup(body,loc('Destination','保存先'));
  const row=workRow(box);
  const folder=workField(row,loc('Folder','フォルダー'),'outFolder','text',base);
  folder.parentElement.classList.add('workFill');
  workAction(row,loc('Browse…','参照…'),async()=>{const p=await api.pick();if(p)folder.value=p});
  const line=workRow(box);
  const lists=[[loc('Favorites','お気に入り'),visibleFavorites().map(f=>[f.path,f.name])],
    [loc('Recent','履歴'),historyDesk.recent('folders').map(p=>[p,p])]];
  for(const [i,[label,choices]] of lists.entries()){
    const s=workSelect(line,'','outList'+i,[['',label],...choices]);s.ariaLabel=label;
    s.onchange=()=>{if(s.value){folder.value=s.value;s.selectedIndex=0}};
  }
  const sub=workField(line,loc('Subfolder','サブフォルダー'),'outSub','text',defaultChild);
  sub.placeholder=loc('Optional, created if missing','任意・なければ作成');
  return ()=>({folder:folder.value.trim(),sub:sub.value.trim()});
}
function rememberFolder({folder,sub}){
  const path=sub?folder.replace(/[\\/]$/,'')+'\\'+sub:folder;
  historyDesk.add('folders',path);
  return path;
}
async function chooseTransfer(mode,count,folder){
  const verb=actionLabel(mode).replace(/…$/,'');
  const {d,body,bottom,status}=workDialog('destinationDialog',verb+' ('+count+')');
  const target=destinationFields(body,folder);
  const prefs=await api.systemOptions();
  if(!d.open)return null;
  const conflict=workSelect(body,loc('Same name','同名ファイル'),'outConflict',[
    ['rename',loc('Keep both (rename)','別名で両方残す')],['skip',loc('Skip','スキップ')],
    ['ask',loc('Ask each time','毎回確認')],['overwrite',loc('Overwrite','上書き')]],prefs.fileConflict||'rename');
  return new Promise(resolve=>{
    d.addEventListener('close',()=>resolve(null),{once:true});
    workAction(bottom,verb,async()=>{
      const opts={...target(),conflict:conflict.value};
      try{
        if(!await api.isDir(opts.folder))throw Error(loc('Select an existing folder','既存のフォルダーを指定してください'));
        if(opts.conflict==='overwrite'&&!confirm(loc('Overwrite matching files?','同名のファイルを上書きしますか？')))return;
        resolve(opts);d.close();
      }catch(e){status.textContent=workError(e)}
    },'transferApply');
  });
}
function batchDate(t,kind='input'){
  const d=new Date(t),pad=n=>String(n).padStart(2,'0');
  if(!Number.isFinite(+d))throw Error(loc('Invalid date','日付が正しくありません'));
  const date=[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())],time=[d.getHours(),d.getMinutes(),d.getSeconds()].map(pad);
  if(kind==='file')return date.join('')+'_'+time.join('');
  if(kind==='exif')return date.join(':')+' '+time.join(':');
  return date.join('-')+'T'+time.join(':');
}
function extractDate(text){
  const m=String(text).match(/(?:^|\D)((?:19|20)\d\d)[-_:\/.]?(\d\d)[-_:\/.]?(\d\d)(?:[T _-]?(\d\d)[:_-]?(\d\d)[:_-]?(\d\d))?(?!\d)/);
  if(!m)throw Error(loc('Date not found','日付を取得できません'));
  const value=m.slice(1,4).join('-')+'T'+(m[4]?m.slice(4).join(':'):'00:00:00');
  const time=Date.parse(value);if(batchDate(time)!==value)throw Error(loc('Invalid date','日付が正しくありません'));
  return time;
}
async function renameFields(rows,template,seq){
  if(!/\{(?:model|seed|width|height|date|created|modified|連番)\}/.test(template))return;
  const fields=[],ctx={id:data.sourceId},reader=/\{(?:model|seed|width|height|date)\}/.test(template)?batchReader():null;
  try{
    for(const r of rows){
      if(seq!==revision||!$('renameDialog').open)return;
      if(reader)$('renameStatus').textContent=loc('Reading image information… ','画像情報を確認中… ')+(fields.length+1)+' / '+rows.length;
      const m=reader?await reader.read(ctx,r,'inspect'):{};
      const model=(m.model||'').split(/[\\/]/).pop().replace(/\.(ckpt|safetensors|gguf)$/i,'').replace(/[<>:"|?*\x00-\x1f]/g,'_');
      const created=batchDate(r.created,'file');
      fields.push({model,seed:m.seed,width:String(m.width||''),height:String(m.height||''),created,
        modified:batchDate(r.modified,'file'),date:template.includes('{date}')&&m.dates?.taken?batchDate(extractDate(m.dates.taken),'file'):created});
    }
    return fields;
  }finally{reader?.end()}
}
function batchDialog(operation,ctx=batchContext()){
  if(!ctx.rows.length)return;
  const {d,body,close,bottom,status}=workDialog('batchDialog',actionLabel(operation).replace(/…$/,'')+' ('+ctx.rows.length+')');
  const time=operation==='timestamps',first=ctx.rows[0],base=first.path.slice(0,first.path.lastIndexOf('\\')+1);
  const reader=batchReader();let running=false,stop=false,plan=null,version=0;
  let changed=false;
  d.onclose=()=>{reader.end();if(changed&&data&&!viewing)void refreshFolder()};
  const settings=workNode(body,'div'),log=workNode(body,'div',null,'workLog');
  const action=workAction(bottom,'',run,'batchApply');
  const cancel=workAction(bottom,loc('Stop after current file','このファイルで停止'),()=>{stop=true;cancel.disabled=true});
  cancel.hidden=true;
  d.oncancel=e=>{if(running){e.preventDefault();stop=true}};
  let options,target,dates;
  if(!time){
    const size=workGroup(settings,loc('Output size','出力サイズ')),line=workRow(size);
    const resize=workField(line,loc('Resize','リサイズ'),'doResize','checkbox',operation==='resize');
    const mode=workSelect(line,'','resizeModeBatch',[['pixels',loc('Pixels','ピクセル')],['long',loc('Long edge','長辺')],['percent',loc('Percentage','割合')],['print',loc('Print size (mm)','印刷サイズ (mm)')]]);
    const presets=workSelect(line,'','resizePreset',[['',loc('Size preset','サイズプリセット')],...[512,768,1024,1280,1536,2048,4096].map(n=>[n,n+' px'])]);
    const wh=workRow(size),num=(name,id,value)=>{const f=workField(wh,name,id,'number',value);f.min='0.01';f.step='any';return f};
    const width=num(loc('Width','幅'),'outWidth',1024),height=num(loc('Height','高さ'),'outHeight',1024);
    const percent=num('%','outPercent',50),dpi=num('DPI','outDpi',300);
    presets.onchange=()=>{if(presets.value){width.value=height.value=presets.value;presets.value='';resize.checked=true;sync()}};
    const toggles=workRow(size);
    const aspect=workField(toggles,loc('Keep aspect ratio','縦横比を維持'),'outAspect','checkbox',true);
    const reduce=workField(toggles,loc('Do not enlarge','拡大しない'),'outReduce','checkbox',true);
    const sampling=workSelect(toggles,'','outSampling',[['high',loc('High quality','高品質補間')],['nearest',loc('Nearest neighbor','ニアレストネイバー')]]);
    const formatGroup=workGroup(settings,loc('Format and metadata','形式とメタデータ')),line2=workRow(formatGroup);
    const format=workSelect(line2,loc('Format','形式'),'outFormat',[['png','PNG'],['jpg','JPEG'],['webp','WebP'],['bmp','BMP'],['tif','TIFF']]);
    const quality=workField(line2,loc('Quality','品質'),'outQuality','number',92);quality.min=1;quality.max=100;
    const keep=workField(line2,loc('Keep generation data','生成情報を保持'),'keepGeneration','checkbox',true);
    const line3=workRow(formatGroup);
    const exif=workField(line3,'Exif','keepExif','checkbox',true),icc=workField(line3,'ICC','keepICC','checkbox',true);
    const sidecar=workField(line3,loc('Also save JSON','JSONも保存'),'outJSON','checkbox',false);
    const hint=workNode(formatGroup,'small');
    function sync(){
      const k=mode.value;mode.disabled=!resize.checked;presets.disabled=!resize.checked||!['pixels','long'].includes(k);
      wh.hidden=toggles.hidden=!resize.checked;
      percent.parentElement.hidden=k!=='percent';width.parentElement.hidden=k==='percent';
      width.parentElement.firstChild.nodeValue=k==='long'?loc('Long edge','長辺'):loc('Width','幅');
      height.parentElement.hidden=aspect.parentElement.hidden=!['pixels','print'].includes(k);
      dpi.parentElement.hidden=k!=='print';quality.parentElement.hidden=!['jpg','webp'].includes(format.value);
      exif.disabled=!keep.checked;
      if(!keep.checked)exif.checked=false;
      hint.textContent=[
        loc('Still image • first frame/page only. Existing files get a new name.','静止画・先頭フレーム／ページのみ。同名の場合は別名で保存します。'),
        format.value!=='png'&&keep.checked?loc('Generation data uses EZ Browser records. Use JSON for other apps.','生成情報はEZ Browser用の形式です。他のアプリ用にはJSONを併用できます。'):'',
        ['bmp','tif'].includes(format.value)?loc('Exif blocks (and BMP ICC) go to JSON.','ExifブロックとBMPのICCはJSONに保存します。'):'',
        ['jpg','bmp'].includes(format.value)?loc('Transparency becomes white.','透明部分は白になります。'):''
      ].filter(Boolean).join(' ');
    }
    for(const f of [mode,format,resize,keep])f.onchange=sync;sync();
    options=()=>{
      for(const f of [width,height,percent,dpi,quality])if(!f.parentElement.hidden&&(!wh.hidden||f===quality)&&(!f.value||!f.checkValidity()))throw Error(loc('Check numeric fields','数値を確認してください'));
      return {format:format.value,quality:+quality.value,resize:resize.checked,mode:mode.value,width:+width.value,height:+height.value,percent:+percent.value,dpi:+dpi.value,
        aspect:aspect.checked,reduce:reduce.checked,sampling:sampling.value,keep:keep.checked,exif:exif.checked,icc:icc.checked,sidecar:sidecar.checked};
    };
    target=destinationFields(settings,base,operation==='resize'?'resized':'converted');
  }else{
    const group=workGroup(settings,loc('Change timestamps','日時を変更')),row=workRow(group);
    const field=workSelect(row,loc('Field','対象'),'stampField',[['modified',loc('File modified','ファイル更新日時')],['created',loc('File created','ファイル作成日時')],['taken',loc('Exif original','Exif 撮影日時')],['digitized',loc('Exif digitized','Exif デジタル化日時')]]);
    const mode=workSelect(row,loc('Source','変更方法'),'stampMode',[['set',loc('Set date and time','日時を指定')],['shift',loc('Shift ± minutes','加減算（分）')],['name',loc('Read from filename','ファイル名から取得')],['taken',loc('Use Exif original','Exif 撮影日時を使用')]]);
    const date=workField(row,'','stampDate','datetime-local',batchDate(Date.now()));date.step=1;
    const shift=workField(row,loc('Minutes','分'),'stampMinutes','number',60);
    const note=workNode(group,'small');
    const dest=workNode(settings,'div');target=destinationFields(dest,base,'exif');
    function sync(){
      date.parentElement.hidden=mode.value!=='set';shift.parentElement.hidden=mode.value!=='shift';
      dest.hidden=['modified','created'].includes(field.value);
      note.textContent=dest.hidden?loc('Updates the original file timestamp after preview.','プレビュー確認後、元ファイルの日時を変更します。'):loc('Existing Exif dates only. Writes new copies without recompressing.','記録済みのExif日時を変更し、再圧縮せず別ファイルに保存します。');
    }
    mode.onchange=field.onchange=sync;sync();
    dates=async row=>{
      const info=await api.batchInfo(ctx.id,row.index);
      const tags=(!dest.hidden||mode.value==='taken')?await reader.read(ctx,row,'dates'):{};
      const before=dest.hidden?info[field.value]:extractDate(tags[field.value]);
      const after=mode.value==='name'?extractDate(row.name.split(/[\\/]/).pop()):mode.value==='taken'?extractDate(tags.taken):
        mode.value==='shift'?(shift.value?before+Number(shift.value)*60000:NaN):Date.parse(date.value);
      const value=batchDate(after,'exif');
      return {key:info.key,field:field.value,exif:!dest.hidden,time:Math.round(after),date:value,description:batchDate(before).replace('T',' ')+' → '+batchDate(after).replace('T',' ')};
    };
  }
  const startLabel=()=>time?(plan?loc('Apply changes','変更を実行'):loc('Preview changes','変更をプレビュー')):loc('Start export','書き出し開始');
  const reset=()=>{version++;plan=null;log.replaceChildren();action.textContent=startLabel();status.textContent=''};
  settings.oninput=reset;reset();
  async function run(){
    if(running)return;
    const preview=time&&!plan,setting=version;
    let ok=0,bad=0;
    const items=[],results=[];
    running=true;stop=false;settings.inert=true;action.disabled=close.disabled=true;cancel.hidden=false;cancel.disabled=false;log.replaceChildren();
    try{
      const output=target(),o=options?.();
      for(const [i,row] of ctx.rows.entries()){
        if(stop||setting!==version)break;
        status.textContent=(i+1)+' / '+ctx.rows.length+'  '+row.name;
        try{
          const stamp=plan?.[i];
          if(preview){
            const item=await dates(row);items.push(item);results.push(row.name+'   '+item.description);
          }else if(stamp&&!stamp.exif){
            await api.batchTime(ctx.id,row.index,stamp);results.push(row.name+'   '+stamp.description);
          }else{
            const info=stamp||await api.batchInfo(ctx.id,row.index);
            const out=await reader.read(ctx,row,stamp?'exif':'encode',stamp||o);
            const path=await api.batchWrite(ctx.id,row.index,{...output,key:info.key,image:out.image,sidecar:out.sidecar});
            results.push((out.w?out.w+' × '+out.h+'   ':'')+path+(out.sidecar?'  + JSON':''));
          }
          ok++;
        }catch(e){bad++;results.push('⚠ '+row.name+'   '+workError(e))}
        if(i%30===0)log.textContent=results.slice(-8).join('\n');
      }
      log.textContent=results.join('\n');
      plan=preview&&!bad&&!stop&&items.length===ctx.rows.length?items:null;
      status.textContent=(stop?loc('Stopped','停止'):preview?loc('Preview','確認'):loc('Done','完了'))+'  '+ok+' / '+ctx.rows.length+(bad?loc('   Failed ','   失敗 ')+bad:'');
      if(!preview&&ok){
        if(!time||!['modified','created'].includes($('stampField').value))rememberFolder(output);
        changed=true;
      }
    }catch(e){status.textContent=workError(e);plan=null}
    finally{running=false;settings.inert=false;action.disabled=close.disabled=false;cancel.hidden=true;action.textContent=startLabel()}
  }
}
