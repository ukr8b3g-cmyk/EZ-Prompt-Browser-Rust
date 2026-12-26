'use strict';
// Generation tools share the viewer's local parser. No indexing on folder open.
const generationTools=(()=>{
  function label(k){
    switch(k){
      case 'positive':return loc('Positive prompt','ポジティブ');
      case 'negative':return loc('Negative prompt','ネガティブ');
      case 'settings':return loc('Settings','生成設定');
      case 'all':return loc('All metadata','全メタデータ');
      case 'part':return loc('Excerpt','部分コピー');
      case 'Seed':return loc('Seed','シード');
      default:return k;
    }
  }
  const short=(s,n=120)=>s.length>n?s.slice(0,n)+'…':s;
  const copyLabel=()=>loc('Copy','コピー');
  const {parts,pairs,fields,describe,field,signature,match}=generationFields;
  function params(container,text){
    container.replaceChildren();
    container.classList.add('genParams');
    for(const [k,v] of pairs(text)){
      const b=workAction(container,short(k+': '+v,80),()=>copyText(v,k));
      b.title=loc('Copy value','値をコピー')+' · '+k+'\n'+v;
    }
  }
  function propertyParams(text){
    const box=$('propertyParams'),section=$('settingsPart');
    box.replaceChildren();
    section.ontoggle=()=>{if(section.open&&!box.childElementCount)params(box,text)};
    if(section.open&&text)params(box,text);
  }

  function partial(positive,negative,origin=historyDesk.origin()){
    if(!positive?.trim()&&!negative?.trim())return msg(loc('No saved prompt information','保存されたプロンプト情報はありません'));
    const {body,bottom,status}=workDialog('generationPartial',actionLabel('partialPrompt'));
    const values={positive,negative},bar=workRow(body);
    const source=workSelect(bar,loc('Source','対象'),'genPartSource',Object.keys(values).filter(k=>values[k]?.trim()).map(k=>[k,label(k)]));
    const area=workNode(body,'textarea');
    area.readOnly=true;area.ariaLabel=loc('Select text to copy','コピーする範囲を選択');
    workNode(body,'small',loc('Select an exact range above or pick terms below. Terms are copied in the original order.','上で範囲を選択するか、下の語句を選んでください。語句は元の順でコピーします。'));
    const chips=workNode(body,'div',null,'genTerms'),preview=workNode(body,'pre',null,'genPreview');
    let terms=[],chosen=new Set(),mode='range',value='';
    const copy=workAction(bottom,loc('Copy selection','選択部分をコピー'),async()=>{
      if(value&&await copyText(value,'part',origin))status.textContent=tr('コピーしました');
    });
    function update(){
      value=mode==='range'?area.value.slice(area.selectionStart,area.selectionEnd):terms.filter((_,i)=>chosen.has(i)).join(', ');
      preview.textContent=value;preview.hidden=!value;copy.disabled=!value;
      status.textContent=value.length+loc(' characters',' 文字');
    }
    const selection=workRow(body);chips.before(selection);
    for(const [name,op] of [[loc('All','全選択'),'all'],[loc('None','選択解除'),'none'],[loc('Invert','選択反転'),'invert']]){
      workAction(selection,name,()=>{
        mode='terms';
        for(const [i,b] of Array.from(chips.children).entries()){
          if(op==='all'||op==='invert'&&!chosen.has(i))chosen.add(i);else chosen.delete(i);
          b.setAttribute('aria-pressed',String(chosen.has(i)));
        }
        update();
      });
    }
    function range(){
      if(mode!=='range'){
        chosen.clear();for(const b of chips.children)b.setAttribute('aria-pressed','false');
      }
      mode='range';update();
    }
    function load(){
      area.value=values[source.value]||'';area.setSelectionRange(0,0);
      terms=parts(area.value);chips.replaceChildren();chosen.clear();
      for(const [i,term] of terms.entries()){
        const b=workAction(chips,term,()=>{
          mode='terms';
          if(chosen.has(i))chosen.delete(i);else chosen.add(i);
          b.setAttribute('aria-pressed',String(chosen.has(i)));update();
        });
        b.setAttribute('aria-pressed','false');
      }
      range();
    }
    area.onselect=area.onkeyup=area.onpointerup=range;
    source.onchange=load;load();
  }

  // Key by original listing and source index, never the filtered list position.
  const cache=new Map();
  let sourceId,cost=0;
  const viewerSizes=new WeakMap();
  function cacheViewer(index,m){
    if(historyDesk.config.noText)return;
    const size=new Blob([JSON.stringify(m)]).size;
    if(size>1024*1024)return;
    viewerSizes.set(m,size);
    if(metaCache.size>=12)metaCache.delete(metaCache.keys().next().value);
    metaCache.set(index,m);
  }
  function resetSearchCache(){cache.clear();cost=0;sourceId=null}
  function clearCache(){resetSearchCache();metaCache.clear()}
  function cacheBytes(){return cost*2+Array.from(metaCache.values()).reduce((n,m)=>n+(viewerSizes.get(m)||0),0)}
  function reader(ctx,dialog){
    if(sourceId!==ctx.id){sourceId=ctx.id;cache.clear();cost=0}
    let worker,closed=false;
    function close(){
      closed=true;worker?.terminate();worker=null;
      dialog.removeEventListener('close',close);
    }
    dialog.addEventListener('close',close,{once:true});
    async function read(row,lookup){
      if(closed||!dialog.open)return null;
      if(cache.has(row.index)&&sourceId===ctx.id)return cache.get(row.index).item;
      if(rawPattern.test(row.name)||/\.(psd|psp|pspimage|tga|ico|jp2|jpf|j2k|jxl)$/i.test(row.name))return null;
      const loaded=ctx.id===data?.sourceId&&data.visible[row.pos]?.index===row.index?metaCache.get(row.pos):null;
      const discard=historyDesk.config.noText;
      const m=loaded||await askWorker(worker??=new Worker('metadata.js'),{url:'/image/'+ctx.id+'/'+row.index,name:row.name,lookup:discard?lookup:null});
      if(closed||!dialog.open)return null;
      if(m.error)throw Error(loc('Could not read generation data.','生成情報を読み込めませんでした。'));
      if(Object.hasOwn(m,'snippet'))return m;
      const item=describe(m);
      if(discard)return item;
      const size=item.positive.length+item.negative.length+item.settings.length+Object.values(item.props).reduce((n,v)=>n+v.length,128);
      if(sourceId===ctx.id&&size<=524288&&!cache.has(row.index)){
        while(cache.size>=12000||cost+size>12000000){
          const key=cache.keys().next().value;cost-=cache.get(key).size;cache.delete(key);
        }
        cache.set(row.index,{item,size});cost+=size;
      }
      return item;
    }
    return {read,close};
  }
  // Align prompt terms in order, accounting for repeated tags. Bound the LCS
  // table for unusually long prompts and still display both original texts.
  function alignment(a,b){
    const left=new Set(),right=new Set();
    let i=0,j=0,x=a.length,y=b.length;
    while(i<x&&j<y&&a[i]===b[j]){left.add(i++);right.add(j++)}
    while(i<x&&j<y&&a[x-1]===b[y-1]){left.add(--x);right.add(--y)}
    if(i===x||j===y||(x-i)*(y-j)>500000)return [left,right];
    const width=y-j+1,start=i,offset=j;
    const table=new Uint32Array((x-i+1)*width);
    for(let p=x-1;p>=i;p--)for(let q=y-1;q>=j;q--){
      const at=(p-start)*width+q-offset;
      table[at]=a[p]===b[q]?1+table[at+width+1]:Math.max(table[at+width],table[at+1]);
    }
    while(i<x&&j<y){
      const at=(i-start)*width+j-offset;
      if(a[i]===b[j]){left.add(i++);right.add(j++)}
      else if(table[at+width]>=table[at+1])i++;
      else j++;
    }
    return [left,right];
  }
  function compare(ctx){
    if(ctx.rows.length<2)throw Error(loc('Select at least two images','画像を2枚以上選択してください'));
    const {d,body,status}=workDialog('promptCompare',actionLabel('promptDiff'));
    const controls=workRow(body),choices=ctx.rows.map((r,i)=>[String(i),r.path||r.name]);
    const a=workSelect(controls,loc('Reference','基準'),'genLeft',choices);
    const b=workSelect(controls,loc('Compare','比較先'),'genRight',choices,'1');
    workAction(controls,loc('Swap','入れ替え'),()=>{[a.value,b.value]=[b.value,a.value];draw()});
    const only=workField(controls,loc('Changes only','変更点のみ'),'diffChangesOnly','checkbox',false);
    const panel=workNode(body,'div');
    only.onchange=()=>panel.classList.toggle('onlyChanges',only.checked);
    let current,origins=[];
    function promptRow(items,k){
      if(!items.some(m=>m[k]))return;
      const section=workGroup(panel,label(k)),cols=workNode(section,'div',null,'genColumns');
      if(items[0][k]===items[1][k])section.classList.add('unchanged');
      const tokens=items.map(m=>m[k].match(/\s+|<[^<>\n]+>|[\p{L}\p{M}\p{N}_]+|[^\s]/gu)||[]);
      const same=alignment(...tokens);
      function excerpt(index,common){
        const chunks=[];
        let part='';
        for(const [i,token] of tokens[index].entries()){
          if(same[index].has(i)===common)part+=token;
          else if(part){chunks.push(part);part=''}
        }
        if(part)chunks.push(part);
        return chunks.map(s=>s.trim()).filter(Boolean).join('\n');
      }
      const actions=workRow(section);cols.before(actions);
      for(const [name,i,common] of [[loc('Copy removed','削除部分をコピー'),0,false],[loc('Copy added','追加部分をコピー'),1,false],[loc('Copy common','共通部分をコピー'),0,true]]){
        const value=excerpt(i,common);
        workAction(actions,name,()=>copyText(value,'part',origins[i])).disabled=!value;
      }
      items.forEach((m,i)=>{
        const col=workNode(cols,'div'),bar=workRow(col);
        workAction(bar,loc('Copy full text','全文コピー'),()=>copyText(m[k],k,origins[i])).disabled=!m[k];
        workAction(bar,loc('Copy part','部分コピー'),()=>partial(k==='positive'?m[k]:'',k==='negative'?m[k]:'',origins[i])).disabled=!m[k];
        const pre=workNode(col,'pre');
        let changed=false,text='';
        function flush(){
          if(!text)return;
          if(changed)workNode(pre,i?'ins':'del',text);else workNode(pre,'span',text,'unchanged');
          text='';
        }
        tokens[i].forEach((token,pos)=>{
          const diff=!same[i].has(pos);
          if(diff!==changed){flush();changed=diff}
          text+=token;
        });
        flush();if(!m[k])pre.textContent='—';
      });
    }
    async function draw(){
      current?.close();panel.replaceChildren();
      if(a.value===b.value){status.textContent=loc('Choose two different files.','異なる画像を選んでください。');return}
      const job=current=reader(ctx,d);
      status.textContent=tr('読み込み中…');
      try{
        const rows=[ctx.rows[a.value],ctx.rows[b.value]],items=[];
        for(const r of rows){
          const m=await job.read(r);
          if(!d.open||job!==current)return;
          items.push(m||describe({}));
        }
        origins=rows.map((r,i)=>{
          const from=historyDesk.origin(r,ctx);
          if(from&&items[i].props.Seed)from.seed=items[i].props.Seed;
          return from;
        });
        const heads=workNode(panel,'div',null,'genColumns');
        for(const r of rows){
          const box=workNode(heads,'div',null,'genFile');
          const image=workNode(box,'img');image.alt='';image.src='/image/'+ctx.id+'/'+r.index;
          workNode(box,'strong',r.name).title=r.path||r.name;
        }
        promptRow(items,'positive');promptRow(items,'negative');
        const keys=[...new Set(items.flatMap(m=>Object.keys(m.props)))];
        const section=workGroup(panel,label('settings'));
        let changes=0;
        for(const k of keys){
          const values=items.map(m=>m.props[k]||''),changed=values[0]!==values[1];
          if(changed)changes++;
          const line=workNode(section,'div',null,'genPair'+(changed?' changed':''));
          workNode(line,'strong',k);
          for(const [i,v] of values.entries()){
            const btn=workAction(line,v||'—',()=>copyText(v,k,origins[i]));btn.disabled=!v;
            btn.title=loc('Copy value','値をコピー');
          }
        }
        if(!changes)section.classList.add('unchanged');
        const raw=workNode(section,'details',null,'unchanged');workNode(raw,'summary',loc('Original settings','元の生成設定'));
        const cols=workNode(raw,'div',null,'genColumns');
        for(const m of items)workNode(cols,'pre',m.settings||'—');
        const empty=items.some(m=>!m.positive&&!m.negative&&!m.settings&&!Object.keys(m.props).length);
        status.textContent=empty?loc('Missing generation data on one or both sides.','生成情報のない画像が含まれています。'):
          items[0].positive===items[1].positive&&items[0].negative===items[1].negative&&!changes&&items[0].settings===items[1].settings?
          loc('No differences.','差分はありません。'):loc('Red: reference • Green: comparison • Changed settings: ','赤は基準側、緑は比較先の差分です。変更された設定は ')+changes+loc('',' 件');
      }catch(e){if(job===current)status.textContent=workError(e)}
      finally{job.close()}
    }
    a.onchange=b.onchange=draw;draw();
  }

  function explore(id,initial=historyDesk.lastQuery()){
    const search=id==='promptSearch',group=id==='groupGeneration',same=id==='sameGeneration';
    const ctx={id:data.sourceId,visible:data.visible},base=ctx.visible[selected];
    const {d,body,bottom,status}=workDialog('generationSearch',actionLabel(id));
    const options=workGroup(body,loc('Current list','現在の一覧')+' · '+ctx.visible.length.toLocaleString());
    const controls=workRow(options),checks=new Map();
    let target,query,reference,job,stopped=false,page=0,groups=[],hits=[],groupPage=0,active=null;
    let refine,candidates=null;
    const pageSize=18,output=workNode(body,'div');
    if(search){
      target=workSelect(controls,loc('Field','検索対象'),'genField',[
        ['prompts',loc('Both prompts','両方のプロンプト')],...['positive','negative','Model','LoRA','Seed','settings'].map(k=>[k,label(k)]),
        ['any',loc('All generation data','すべての生成情報')]
      ]);
      query=workField(controls,loc('Find','検索語'),'genQuery','text','');
      if(initial){target.value=initial.scope;query.value=initial.text}
      query.parentElement.classList.add('workFill');
      query.placeholder=loc('Words or "exact phrase"','複数語 または "完全なフレーズ"');
      workNode(options,'small',loc('Space-separated words must all occur. Seed matches the full number.','スペース区切りですべての語を含む画像を探します。シードは数値全体で一致させます。'));
      refine=workField(workRow(options),loc('Search within previous results','前の検索結果だけを再検索'),'genRefine','checkbox',false);
      refine.disabled=true;
      query.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();start.click()}};
    }else{
      if(same)workNode(controls,'strong',loc('Reference: ','基準画像　')+base.name);
      const row=workRow(options);
      fields.forEach((k,i)=>checks.set(k,workField(row,label(k),'genCheck'+i,'checkbox',k==='Model')));
      workNode(options,'small',loc('All checked values must match exactly. Images missing any selected field are skipped.','チェックした項目がすべて一致する画像を対象にします。指定項目の記録がない画像は除外します。'));
    }
    const start=workAction(bottom,search?loc('Search','検索'):group?loc('Group','グループ化'):loc('Find matches','一致する画像を検索'),scan);
    const stop=workAction(bottom,loc('Stop','中止'),()=>{stopped=true;stop.disabled=true});
    stop.hidden=true;
    d.addEventListener('close',()=>{invalidate();reference=candidates=null},{once:true});
    const selectedFields=()=>[...checks].filter(([,c])=>c.checked).map(([k])=>k);
    const current=()=>ctx.id===data?.sourceId&&ctx.visible===data.visible;
    function pick(rows){
      if(!current()){status.textContent=loc('Listing changed. Reopen this dialog.','一覧が変わりました。画面を開き直してください。');return}
      d.close();
      if(rows.length>1&&viewing)exitView();
      if(rows.length===1)return choose(rows[0].pos,{reveal:true});
      resetPicked();
      for(const row of rows)batchIndices.add(row.pos);
      batchAnchor=rows[0].pos;choose(batchAnchor,{keepPicked:true,reveal:true});paintPicked();
    }
    function pager(bar,count,at,go){
      const pages=Math.ceil(count/pageSize);
      if(pages<=1)return;
      workAction(bar,'‹',()=>go(at-1)).disabled=at===0;
      workNode(bar,'span',(at+1)+' / '+pages);
      workAction(bar,'›',()=>go(at+1)).disabled=at+1===pages;
    }
    function showGroups(){
      releasePreviews();
      active=null;output.replaceChildren();
      const bar=workRow(output);
      workNode(bar,'strong',groups.length+loc(' groups',' グループ'),'workFill');
      pager(bar,groups.length,groupPage,n=>{groupPage=n;showGroups()});
      for(const g of groups.slice(groupPage*pageSize,(groupPage+1)*pageSize)){
        const line=workNode(output,'div',null,'genGroup');
        const b=workAction(line,g.rows.length+loc(' images',' 枚')+'　'+short(g.title,200),()=>{
          active=g;page=0;showRows(g.rows);
        });
        b.title=g.title;
      }
      body.scrollTop=0;
    }
    const previewUrls=[];
    function releasePreviews(){while(previewUrls.length)URL.revokeObjectURL(previewUrls.pop())}
    function showRows(rows){
      releasePreviews();
      output.replaceChildren();if(!rows.length)return;
      if(active){
        workAction(output,loc('‹ Groups','‹ グループ一覧'),showGroups);
        workNode(output,'p',active.title,'genDescription');
      }
      const bar=workRow(output);
      workAction(bar,loc('Select in browser','一覧で選択')+' ('+rows.length+')',()=>pick(rows));
      pager(bar,rows.length,page,n=>{page=n;showRows(rows)});
      for(const r of rows.slice(page*pageSize,(page+1)*pageSize)){
        const line=workNode(output,'div',null,'genResult');
        const img=workNode(line,'img');img.alt='';img.loading='lazy';img.decoding='async';
        const src=thumbs.get(r.pos)?.src,fallback='/image/'+ctx.id+'/'+r.index;
        if(src)img.src=src;
        else ThumbCache.get(rowStat(ctx.visible[r.pos]).key).then(hit=>{
          if(!img.isConnected)return;
          if(!hit?.blob){img.src=fallback;return}
          const url=URL.createObjectURL(hit.blob);previewUrls.push(url);
          img.src=url;
        }).catch(()=>{if(img.isConnected)img.src=fallback});
        const title=workAction(line,r.name,()=>pick([r]));
        if(r.snippet)workNode(title,'small',r.snippet);
        if(base&&r.index!==base.index)workAction(line,loc('Compare','差分比較'),()=>compare({id:ctx.id,rows:[base,r]}));
      }
      body.scrollTop=0;
    }
    function invalidate(){
      releasePreviews();
      output.replaceChildren();status.textContent='';groups=[];hits=[];active=null;page=groupPage=0;
    }
    options.oninput=e=>{if(e.target!==refine)invalidate()};
    async function scan(){
      if(start.disabled||!current())return;
      invalidate();
      const keys=selectedFields(),scope=target?.value;
      const words=search?Array.from(query.value.toLowerCase().matchAll(/"([^"]+)"|([^\s"]+)/g),m=>m[1]||m[2]):[];
      if(search?!words.length:!keys.length){
        status.textContent=search?loc('Enter a search term.','検索語を入力してください。'):loc('Choose at least one field.','項目を1つ以上選択してください。');return;
      }
      if(search)historyDesk.query(query.value.trim(),scope);
      const lookup=search?{words,scope}:null;
      // Reuse only row positions on refinement, without retaining prior prompt strings.
      const subset=refine?.checked?candidates:null,total=subset?.length??ctx.visible.length;
      const wanted=same?signature(reference,keys):null;
      const buckets=new Map();
      let errors=0,missing=0,done=0;
      stopped=false;options.disabled=start.disabled=true;stop.hidden=stop.disabled=false;
      const progress=()=>{status.textContent=loc('Reading ','読み込み中　')+done+' / '+total};
      progress();
      try{
        job=reader(ctx,d);
        for(let offset=0;offset<total;offset++){
          const pos=subset?subset[offset]:offset,row=ctx.visible[pos];
          if(stopped||!d.open||!current())break;
          done++;
          if(done%32===0){progress();await new Promise(resolve=>setTimeout(resolve,0))}
          if(same&&row.index===base.index)continue;
          const result={pos,index:row.index,name:row.name};
          let m;
          try{m=await job.read(result,lookup)}catch{errors++;continue}
          if(!m){missing++;continue}
          if(search){
            result.snippet=m.snippet??match(m,scope,words);
            if(result.snippet)hits.push(result);
          }else{
            const key=signature(m,keys);
            if(!key){missing++;continue}
            if(same){if(key===wanted)hits.push(result);continue}
            if(!buckets.has(key))buckets.set(key,{title:keys.map(k=>label(k)+': '+short(field(m,k),320)).join('  ·  '),rows:[]});
            buckets.get(key).rows.push(result);
          }
        }
        if(!d.open)return;
        if(!current())throw Error(loc('Listing changed. Reopen this dialog.','一覧が変わりました。画面を開き直してください。'));
        groups=[...buckets.values()].sort((a,b)=>b.rows.length-a.rows.length);
        if(search&&!stopped&&!errors){
          candidates=hits.map(r=>r.pos);refine.disabled=!candidates.length;refine.checked=false;
          refine.parentElement.lastChild.textContent=loc('Search within previous results','前の検索結果だけを再検索')+' ('+candidates.length+')';
        }
        if(group)showGroups();else showRows(hits);
        status.textContent=[
          stopped?loc('Stopped','中止'):loc('Done','完了'),done+' / '+total,
          group?groups.length+loc(' groups',' グループ'):hits.length+loc(' matches',' 件一致'),
          missing?loc('Skipped ','対象外 ')+missing:'',errors?loc('Read errors ','読込エラー ')+errors:''
        ].filter(Boolean).join(' · ');
      }catch(e){status.textContent=workError(e)}
      finally{job?.close();options.disabled=start.disabled=false;stop.hidden=true}
    }
    if(same){
      start.disabled=options.disabled=true;status.textContent=tr('読み込み中…');
      const init=reader(ctx,d);
      init.read({...base,pos:selected}).then(m=>{
        if(!d.open)return;
        reference=m;
        for(const [k,c] of checks){
          const v=m&&field(m,k);
          c.disabled=!v;c.checked=!!v&&!['positive','negative','Seed','Model hash'].includes(k);
          c.parentElement.title=v||loc('Not recorded','記録なし');
        }
        if(!selectedFields().length){
          const first=[...checks.values()].find(c=>!c.disabled);
          if(!first){status.textContent=loc('No recorded settings.','生成条件が記録されていません。');return}
          first.checked=true;
        }
        status.textContent='';start.disabled=options.disabled=false;
      }).catch(e=>{status.textContent=workError(e)}).finally(()=>init.close());
    }else if(search){query.focus();if(initial?.run&&query.value)void scan()}
  }
  function run(id){
    if(id==='copyHistory')return historyDesk.copyDialog();
    if(id==='promptDiff')return compare({id:data.sourceId,rows:selectedRows()});
    return explore(id);
  }
  return {run,compare,label,params,propertyParams,partial,explore,cacheViewer,clearCache,resetSearchCache,cacheBytes};
})();