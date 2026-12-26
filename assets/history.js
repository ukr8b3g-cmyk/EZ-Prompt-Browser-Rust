'use strict';
// Only explicit copy actions are recorded. Browsing and metadata scans never write copies.
const historyDesk=(()=>{
  const day=86400000,limitBytes=5*1024*1024,pinLimit=100;
  const labels={
    copies:['Prompt copies','コピー履歴'],search:['Searches','検索履歴'],folders:['Destinations','移動・出力先'],
    navigation:['Back / forward','戻る・進む'],pins:['Pinned copies','固定したコピー'],session:['Restore last view','前回の画面復元情報']
  };
  const title=k=>loc(...labels[k]);
  const config=Object.assign({
    copies:{limit:50,days:saved('keepGenerationCopies',false)?7:-1,enabled:saved('recordGenerationCopies',true)},
    search:{limit:saved('quickSearchHistorySize',5)||5,days:30,enabled:saved('quickSearchHistorySize',5)>0},
    folders:{limit:24,days:30,enabled:true},navigation:{limit:100,days:-1,enabled:true},
    forget:false,noText:true,rememberQuery:false,auto:true
  },saved('retentionV1',{}));
  const types=['copies','search','folders','navigation'];
  let copies=[],terms=[],folders=[],warning='',db,loaded=false,version=0,queue=Promise.resolve();
  const sizes=new WeakMap();
  function size(r){
    if(!sizes.has(r))sizes.set(r,new Blob([JSON.stringify(r)]).size);
    return sizes.get(r);
  }
  const expiry=(k,r)=>config.auto&&config[k].days>0&&!r.pin?r.time+config[k].days*day:Infinity;
  const persistent=k=>!config.forget&&config[k].days!==-1;
  const safePut=(key,value)=>{
    try{if(value==null)localStorage.removeItem(key);else put(key,value);return true}
    catch{msg(loc('Unable to save history settings.','履歴設定を保存できませんでした。'));return false}
  };
  function loadList(key,legacy){
    const existing=saved(key,null);
    if(Array.isArray(existing))return existing;
    return saved(legacy,[]).filter(s=>typeof s==='string').map(text=>({text,time:Date.now()}));
  }
  function writeLists(){
    for(const [k,key,legacy,rows] of [['search','timedSearches','quickSearchTerms',terms],['folders','timedFolders','outputHistory',folders]]){
      if(safePut(key,persistent(k)&&rows.length?rows:null))safePut(legacy,null);
    }
    if($('clearSearchHistory'))$('clearSearchHistory').disabled=!terms.length;
  }
  function openDB(){
    return new Promise((ok,fail)=>{
      const request=indexedDB.open('ez-generation-history',1);
      request.onblocked=()=>fail(Error('History storage busy'));
      request.onupgradeneeded=()=>request.result.createObjectStore('copies');
      request.onsuccess=()=>ok(request.result);request.onerror=()=>fail(request.error);
    });
  }
  function transact(mode,fn){
    return new Promise((ok,fail)=>{
      const tx=db.transaction('copies',mode),req=fn(tx.objectStore('copies'));
      tx.oncomplete=()=>ok(req?.result);tx.onabort=()=>fail(tx.error);
    });
  }
  const storageProblem=()=>{warning=loc('History storage unavailable. Changes may be session-only.','履歴の保存に失敗しました。変更が次回に反映されない可能性があります。');msg(warning)};
  const stored=new Map();
  function saveCopies(){
    if(!db){if(stored.size||copies.length)storageProblem();return}
    const serial=++version;
    queue=queue.then(async()=>{
      if(serial!==version)return;
      const next=new Map(copies.filter(r=>r.pin||persistent('copies')).map(r=>[r.id,r]));
      if(next.size===stored.size&&[...next].every(([id,r])=>stored.get(id)===r)&&!localStorage.getItem('generationCopies'))return;
      await transact('readwrite',store=>{
        for(const id of stored.keys())if(!next.has(id))store.delete(id);
        for(const [id,row] of next)if(row!==stored.get(id))store.put(row,id);
      });
      stored.clear();for(const [id,r] of next)stored.set(id,r);
      safePut('generationCopies',null);warning='';
    }).catch(storageProblem);
    return queue;
  }
  async function init(){
    terms=loadList('timedSearches','quickSearchTerms');folders=loadList('timedFolders','outputHistory');
    const legacy=saved('generationCopies',[]);
    try{
      db=await openDB();
      copies=await transact('readonly',store=>store.getAll());
      copies.sort((a,b)=>b.time-a.time);
      for(const r of copies)stored.set(r.id,r);
    }catch{storageProblem()}
    for(const r of legacy){
      if(typeof r?.text!=='string'||typeof r.kind!=='string'||copies.some(x=>x.text===r.text&&x.kind===r.kind))continue;
      copies.push({id:crypto.randomUUID(),text:r.text,kind:r.kind,time:r.time||Date.now()});
    }
    loaded=true;
    tidy(true);
    if(!config.rememberQuery||!persistent('search'))forgetQuery();
    const savedSession=saved('session',null);
    if(savedSession?.criteria?.search&&!canRestore(savedSession.criteria.search)){
      savedSession.criteria.search='';safePut('session',savedSession);
    }
    syncNav();
  }
  function trimCopies(list){
    let used=0,count=0;
    const keep=new Set();
    for(const item of list.filter(r=>r.pin))used+=size(item);
    for(const item of list){
      if(item.pin)continue;
      const bytes=size(item);
      if(++count>config.copies.limit||used+bytes>limitBytes)break;
      used+=bytes;keep.add(item);
    }
    return list.filter(r=>r.pin||keep.has(r));
  }
  function tidy(force=false){
    if(!loaded)return;
    const now=Date.now();
    const clean=(k,rows)=>rows.filter(r=>expiry(k,r)>now).slice(0,config[k].limit);
    const before=terms.length+folders.length,total=copies.length;
    terms=clean('search',terms);folders=clean('folders',folders);
    copies=trimCopies(copies.filter(r=>expiry('copies',r)>now));
    if(force||before!==terms.length+folders.length)writeLists();
    if(force||total!==copies.length)saveCopies();

  }
  function add(k,text,scope='file'){
    if(!config[k].enabled||!text?.trim())return;
    if(text.length>32768){msg(loc('Text too long for history.','長い検索語は履歴に保存しません。'));return}
    const rows=k==='search'?terms:folders,lower=text.toLowerCase();
    const next=[{text,time:Date.now(),scope},...rows.filter(r=>r.text.toLowerCase()!==lower||(r.scope||'file')!==scope)];
    if(k==='search')terms=next;else folders=next;
    tidy();writeLists();
  }
  function recent(k){
    tidy();
    return k==='folders'?folders.map(r=>r.text):terms;
  }
  function forgetQuery(){
    if($('generationQuery'))$('generationQuery').value='';
  }
  function lastQuery(){
    tidy();
    if(!config.rememberQuery||!config.search.enabled)return null;
    const row=terms.find(r=>r.scope&&r.scope!=='file');
    return row?{text:row.text,scope:row.scope}:null;
  }
  function query(text,scope){
    if(config.rememberQuery&&config.search.enabled){
      add('search',text,scope);
    }
  }
  function syncNav(){
    const n=config.navigation.enabled?config.navigation.limit:0;
    if(!n&&history.length){history=[history[cursor]];cursor=0}
    if(history.length>n+1){
      const offset=Math.max(0,cursor-n);
      history=history.slice(offset,offset+n+1);cursor-=offset;
    }
    $('back').disabled=cursor<=0;$('forward').disabled=cursor>=history.length-1;
  }
  function origin(r=data?.visible[selected],ctx=data){
    if(!r)return null;
    if(r.path)return {path:r.path,key:JSON.stringify([r.path.toLowerCase(),r.bytes,r.modified])};
    if(!ctx||ctx.archive||ctx.id!==data.id&&ctx.id!==data.sourceId)return null;
    const row=r.pos!=null?data.visible[r.pos]:r;
    if(!row)return null;
    return {path:data.dir.replace(/[\\/]$/,'')+'\\'+row.name,key:rowStat(row).key};
  }
  function record(kind,text,source){
    if(!loaded||!config.copies.enabled||!text?.trim())return;
    if(text.length>limitBytes)return loc('Copied. Too large for history.','コピーしました。履歴の容量上限を超えています。');
    const old=copies.find(r=>r.text===text&&r.kind===kind);
    const row={id:old?.id||crypto.randomUUID(),kind,text,time:Date.now(),pin:old?.pin||false,source:source||old?.source};
    if(kind==='positive'&&source?.seed)row.seed=source.seed;
    const next=trimCopies([row,...copies.filter(r=>r!==old&&expiry('copies',r)>Date.now())]);
    if(!next.includes(row)||row.pin&&next.filter(r=>r.pin).reduce((n,r)=>n+size(r),0)>limitBytes)
      return loc('Copied. History is full.','コピーしました。容量上限のため履歴には保存していません。');
    copies=next;saveCopies();
  }
  function clearSearch(){
    terms=[];writeLists();forgetQuery();searchEdited=false;
    $('quickSearchHistory').replaceChildren();
    for(const row of history)if(row.criteria)row.criteria.search='';
    const session=saved('session',null);
    if(session?.criteria){session.criteria.search='';safePut('session',session)}
  }
  function canRestore(term){
    return config.search.enabled&&persistent('search')&&terms.some(r=>(r.scope||'file')==='file'&&r.text===term&&expiry('search',r)>Date.now());
  }
  function snapshotForDisk(){
    const state=snapshot();
    if(!canRestore(state.criteria.search))state.criteria.search='';
    return state;
  }
  function manageLists(){
    tidy();
    const {body,status}=workDialog('manageLists',loc('Manage recent items','履歴を個別に整理'));
    const source=workSelect(workRow(body),loc('Type','種類'),'listHistoryType',['search','folders','navigation'].map(k=>[k,title(k)]));
    const list=workNode(body,'div');
    function draw(){
      list.replaceChildren();
      const k=source.value,entries=k==='search'?terms:k==='folders'?folders:history.filter((r,i)=>i!==cursor);
      for(const item of entries){
        const row=workRow(list),info=workNode(row,'div',null,'workFill');
        workNode(info,'div',item.text||item.dir,'recentValue');
        const end=expiry(k,item);
        workNode(info,'small',new Date(item.time).toLocaleString(language)+(Number.isFinite(end)&&persistent(k)?' → '+new Date(end).toLocaleString(language):''));
        workAction(row,loc('Remove','削除'),()=>{
          if(k==='navigation'){
            const current=history[cursor];history=history.filter(r=>r!==item);cursor=history.indexOf(current);syncNav();
          }else if(k==='search'){
            terms=terms.filter(r=>r!==item);writeLists();$('quickSearchHistory').replaceChildren();
            if($('generationQuery').value===item.text)forgetQuery();
            const state=saved('session',null);
            if(state?.criteria?.search===item.text){state.criteria.search='';safePut('session',state)}
          }else{folders=folders.filter(r=>r!==item);writeLists()}
          draw();
        });
      }
      status.textContent=entries.length+loc(' entries',' 件');
    }
    source.onchange=draw;draw();
  }
  function clearDialog(){
    tidy();
    const {body,status,bottom,d}=workDialog('clearHistories',loc('Clear histories','履歴を一括クリア'));
    const range=workSelect(workRow(body),loc('Time range','削除する期間'),'historyRange',[
      ['all',loc('All time','すべての期間')],['1',loc('Last hour','過去1時間')],['24',loc('Last 24 hours','過去24時間')],
      ['168',loc('Last 7 days','過去7日間')],['-720',loc('Older than 30 days','30日より古い履歴')],['-2160',loc('Older than 90 days','90日より古い履歴')]
    ]);
    const choices=new Map(),counts=new Map(),now=Date.now();
    const match=r=>range.value==='all'||(Number(range.value)>0?r.time>=now-Number(range.value)*3600000:r.time<now+Number(range.value)*3600000);
    const timeOf=r=>r.time?r:{time:now};
    const rows=()=>({copies:copies.filter(r=>!r.pin),pins:copies.filter(r=>r.pin),search:terms,folders,
      navigation:history.filter((r,i)=>i!==cursor),session:[saved('session',null)].filter(Boolean)});
    for(const k of [...types,'session','pins']){
      const row=workRow(body);
      const c=workField(row,title(k),'remove'+k,'checkbox',types.includes(k));
      c.parentElement.classList.add('workFill');choices.set(k,c);counts.set(k,workNode(row,'span'));
    }
    workNode(body,'small',loc('Images, ratings, favorites, notes, basket, catalog and Windows clipboard are unaffected.','画像・評価・お気に入り・メモ・バスケット・カタログ・Windowsのクリップボードは変更しません。'));
    const clear=workAction(bottom,loc('Clear selected','選択した履歴を消去'),async()=>{
      const set=new Set(targets());
      if(!set.size||!confirm(loc('Delete these history entries? ','履歴を消去しますか？　')+set.size+loc(' entries',' 件')))return;
      const keep=r=>!set.has(r);
      copies=copies.filter(keep);folders=folders.filter(keep);
      if(terms.some(r=>!keep(r))||choices.get('search').checked&&range.value==='all'){
        const remaining=terms.filter(keep);clearSearch();terms=remaining;
      }
      const current=history[cursor];
      history=history.filter(keep);cursor=history.indexOf(current);syncNav();
      if(choices.get('session').checked&&counts.get('session').dataset.count==='1'){
        safePut('session',null);safePut('lastDir',null);suppressSession=true;
      }
      writeLists();await saveCopies();
      if(warning){status.textContent=warning;return}
      d.close();msg(loc('Cleared history entries: ','消去した履歴　')+set.size);
    });
    function targets(){
      const chosen=[];
      for(const [k,list] of Object.entries(rows())){
        const items=list.filter(r=>match(timeOf(r)));
        counts.get(k).textContent=items.length+loc(' entries',' 件');counts.get(k).dataset.count=String(items.length);
        if(choices.get(k).checked)chosen.push(...items);
      }
      return chosen;
    }
    function refresh(){
      const n=targets().length;
      status.textContent=loc('Selected: ','削除対象　')+n+loc(' entries',' 件');clear.disabled=!n;
    }
    body.onchange=refresh;refresh();
  }

  function copyDialog(){
    tidy();
    const {d,body,status,bottom}=workDialog('generationHistory',loc('Copy history','コピー履歴'));
    const bar=workRow(body);
    const kinds=[['',loc('All types','すべて')],['*',title('pins')],...new Set(copies.map(r=>r.kind))].map(x=>Array.isArray(x)?x:[x,generationTools.label(x)]);
    const kind=workSelect(bar,'','historyKind',kinds);kind.ariaLabel=loc('Type','種類');
    const q=workField(bar,loc('Search','履歴内検索'),'historyFind','search','');q.parentElement.classList.add('workFill');
    const list=workNode(body,'div'),pager=workRow(body);
    let urls=[],page=0,render=0;
    function release(){urls.forEach(url=>URL.revokeObjectURL(url));urls=[]}
    d.addEventListener('close',release);
    const clear=workAction(bottom,loc('Clear unpinned','通常履歴をクリア'),()=>{
      if(confirm(loc('Remove all unpinned copies?','固定していないコピー履歴をすべて消去しますか？'))){
        copies=copies.filter(r=>r.pin);saveCopies();draw();
      }
    });
    workAction(bottom,loc('Settings','履歴設定'),()=>{
      d.close();
      const viewer=$('generationDialog');if(viewer?.open)viewer.close();
      if(!$('prefs').open)$('options').click();
      const tab=Array.from($('commandPrefs').children).findIndex(s=>s.contains($('historyPolicies')));
      if(tab>=0)$('prefRail').children[tab].click();
    });
    function draw(){
      tidy();release();const token=++render;
      list.replaceChildren();pager.replaceChildren();
      const term=q.value.trim().toLowerCase(),pins=copies.filter(r=>r.pin);
      const rows=[...pins,...copies.filter(r=>!r.pin)].filter(r=>
        (!kind.value||(kind.value==='*'?r.pin:r.kind===kind.value))&&(!term||r.text.toLowerCase().includes(term)||r.source?.path?.toLowerCase().includes(term)));
      page=Math.min(page,Math.max(0,Math.ceil(rows.length/10)-1));
      clear.disabled=!copies.some(r=>!r.pin);
      status.textContent=warning||[rows.length+loc(' shown',' 件表示'),'★ '+pins.length+'/'+pinLimit,displayBytes(copies.reduce((n,r)=>n+size(r),0))+' / 5 MiB'].join(' · ');
      if(!rows.length)workNode(list,'p',loc('No matching entries.','該当する履歴はありません。'));
      for(const r of rows.slice(page*10,page*10+10)){
        const item=workNode(list,'div',null,'genHistoryEntry'),head=workRow(item);
        if(r.source?.key){
          const img=workNode(head,'img');img.alt='';img.hidden=true;
          ThumbCache.get(r.source.key).then(hit=>{
            if(hit?.blob&&token===render&&d.open){img.src=URL.createObjectURL(hit.blob);urls.push(img.src);img.hidden=false}
          }).catch(()=>{});
        }
        const info=workNode(head,'div',null,'workFill');
        workNode(info,'strong',generationTools.label(r.kind));
        const date=t=>new Date(t).toLocaleString(language);
        const end=expiry('copies',r);
        workNode(info,'small',date(r.time)+' · '+(r.pin?loc('Pinned','固定中'):!persistent('copies')?loc('Session only','終了まで'):
          Number.isFinite(end)?loc('Expires ','期限 ')+date(end):loc('No expiry','期限なし')));
        if(r.source?.path){
          const b=workAction(head,loc('Source','元画像'),()=>{
            d.close();if($('generationDialog')?.open)$('generationDialog').close();
            if($('prefs').open)$('prefs').close();
            void openPath(r.source.path,{restore:{criteria:{}}});
          });
          b.title=r.source.path;
        }
        workAction(head,loc('Copy','コピー'),async()=>{
          if(await copyText(r.text,r.kind,r.source||null)){draw();status.textContent=tr('コピーしました')}
        });
        if(r.seed){
          const b=workAction(head,loc('Copy seed','シードをコピー'),async()=>{
            if(await copyText(r.seed,'Seed',r.source)){draw();status.textContent=tr('コピーしました')}
          });
          b.title='Seed: '+r.seed;
        }
        const pin=workAction(head,r.pin?'★':'☆',()=>{
          if(!r.pin&&pins.length>=pinLimit){status.textContent=loc('Unpin another item first.','固定上限です。ほかの固定を解除してください。');return}
          if(!r.pin&&!persistent('copies')&&!confirm(loc('Pin this item on this PC across sessions?','固定した内容は終了後もこのPCに保存します。固定しますか？')))return;
          if(!db&&!r.pin){storageProblem();status.textContent=warning;return}
          copies=trimCopies([{...r,pin:!r.pin,time:Date.now()},...copies.filter(x=>x!==r)]);
          saveCopies();draw();
        });
        pin.title=pin.ariaLabel=r.pin?loc('Unpin','固定を解除'):loc('Pin on this PC','このPCに固定');
        workAction(head,loc('Delete','削除'),()=>{
          if(r.pin&&!confirm(loc('Delete pinned copy?','固定した履歴を削除しますか？')))return;
          copies=copies.filter(x=>x!==r);saveCopies();draw();
        });
        workNode(item,'pre',r.text);
      }
      if(rows.length>10){
        workAction(pager,'‹',()=>{page--;draw();body.scrollTop=0}).disabled=!page;
        workNode(pager,'span',(page+1)+' / '+Math.ceil(rows.length/10));
        workAction(pager,'›',()=>{page++;draw();body.scrollTop=0}).disabled=(page+1)*10>=rows.length;
      }
    }
    kind.onchange=q.oninput=()=>{page=0;draw()};draw();
  }
  function settings(section){
    const box=section('Retention','履歴の保存'),tools=section('History controls','履歴の管理');
    box.id='historyPolicies';
    workNode(box,'p',loc('Record • Maximum entries • Retention','記録する項目　／　最大件数　／　保存期間'));
    const periods=[['-1',loc('This session','終了まで')],...[1,3,7,14,30,90,180,365].map(n=>[String(n),n+loc(' days','日')]),['0',loc('No expiry','期限なし')],['custom',loc('Custom days','日数を指定')]];
    function update(){
      safePut('retentionV1',config);
      if(!config.rememberQuery||!config.search.enabled)forgetQuery();
      if(!config.rememberQuery){terms=terms.filter(r=>!r.scope||r.scope==='file');$('quickSearchHistory').replaceChildren()}
      if(!persistent('search')||!config.search.enabled){
        const state=saved('session',null);
        if(state?.criteria?.search){state.criteria.search='';safePut('session',state)}
      }
      if(config.noText)generationTools.clearCache();
      tidy(true);syncNav();
      $('searchHistorySize').value=config.search.enabled?config.search.limit:0;
      cacheInfo();
    }
    for(const k of types){
      const c=config[k],row=workRow(box);
      const on=workField(row,title(k),'record_'+k,'checkbox',c.enabled);
      on.parentElement.classList.add('workFill');
      const limit=workField(row,'','limit_'+k,'number',c.limit);limit.ariaLabel=title(k)+loc(' limit',' 最大件数');limit.min=1;
      const custom=!periods.some(([v])=>v===String(c.days));
      const days=workSelect(row,'','days_'+k,periods,custom?'custom':String(c.days));days.ariaLabel=title(k)+loc(' retention',' 保存期間');
      const n=workField(row,loc('Days','日'),'custom_'+k,'number',c.days>0?c.days:30);n.min=1;n.max=36500;
      n.parentElement.hidden=!custom;days.disabled=k==='navigation';
      on.onchange=()=>{c.enabled=on.checked;update()};
      limit.onchange=()=>{
        if(!Number.isSafeInteger(limit.valueAsNumber)||limit.valueAsNumber<1){limit.value=c.limit;return}
        if(limit.valueAsNumber<c.limit&&!confirm(loc('Remove older entries beyond this limit?','新しい上限を超える古い履歴を整理しますか？'))){limit.value=c.limit;return}
        c.limit=limit.valueAsNumber;update();
      };
      days.onchange=n.onchange=()=>{
        n.parentElement.hidden=days.value!=='custom';
        if(!n.reportValidity()){n.value=c.days>0?c.days:30;return}
        const next=days.value==='custom'?n.valueAsNumber:Number(days.value);
        if(next!==c.days&&!confirm(loc('Apply the new retention period and remove expired entries?','新しい保存期間を適用しますか？ 期限切れの履歴は削除されます。「終了まで」では通常履歴のディスク保存を解除します。'))){
          days.value=periods.some(([v])=>v===String(c.days))?String(c.days):'custom';
          n.parentElement.hidden=days.value!=='custom';n.value=c.days>0?c.days:30;return;
        }
        c.days=next;update();
      };
    }
    for(const [key,en,ja] of [
      ['auto','Expire older entries automatically','保存期限を過ぎた履歴を自動削除'],
      ['forget','Keep all unpinned history in memory only','通常履歴を終了時に消去（ディスク保存しない）'],
      ['rememberQuery','Remember generation search terms and fields','生成情報の検索語と検索対象を記憶する'],
      ['noText','Discard prompt text after viewing or searching','閲覧・検索後にプロンプト本文をメモリに保持しない']
    ]){
      const c=workField(workRow(box),loc(en,ja),'policy_'+key,'checkbox',config[key]);
      c.onchange=()=>{
        if(key==='forget'&&c.checked&&!confirm(loc('Remove saved unpinned history from disk now?','保存済みの通常履歴をディスクから消去し、終了までメモリに保持しますか？'))){c.checked=false;return}
        config[key]=c.checked;update();
      };
    }
    workNode(box,'small',loc('Turning recording off stops new entries. Pins persist separately (100 max). Copies including pins share 5 MiB. Explicit copies and catalog registration are separate from browsing.','記録をオフにすると新規追加を停止します。固定は最大100件で、終了後も残ります。コピー履歴は固定を含め合計5 MiBまで。明示的なコピーとカタログ登録は閲覧・検索とは別に管理します。'));
    const actions=workRow(tools);
    workAction(actions,loc('Copy history','コピー履歴'),copyDialog);
    workAction(actions,loc('Details…','個別に整理…'),manageLists);
    workAction(actions,loc('Clear histories…','履歴を一括クリア…'),clearDialog);
    $('searchHistorySize').onchange=e=>{
      const v=e.target.valueAsNumber;
      if(!Number.isSafeInteger(v)||v<0){e.target.value=config.search.enabled?config.search.limit:0;return}
      if(v&&v<config.search.limit&&!confirm(loc('Remove older searches beyond the new limit?','新しい上限を超える古い検索履歴を整理しますか？'))){
        e.target.value=config.search.limit;return;
      }
      if(v)config.search.limit=v;
      config.search.enabled=v>0;
      $('record_search').checked=v>0;$('limit_search').value=config.search.limit;
      update();
    };
    $('searchHistorySize').value=config.search.enabled?config.search.limit:0;
    return [box,tools];
  }
  let suppressSession=false;
  function diskSession(){
    if(suppressSession)return;
    if(data&&options.resume)safePut('session',snapshotForDisk());
  }
  function nextFolder(){suppressSession=false}

  function cacheInfo(){
    const out=$('genCacheInfo');if(!out)return;
    out.textContent=loc('Generation data (est.) ','生成情報（概算） ')+displayBytes(generationTools.cacheBytes())+' · '+loc('Model matches ','モデル照合 ')+displayBytes(size(Object.fromEntries(modelCache)));
  }
  function caches(section){
    const box=section('Cache management','キャッシュ管理');
    workNode(box,'p').id='genCacheInfo';
    const bar=workRow(box);
    workAction(bar,loc('Release generation cache','生成情報を解放'),()=>{generationTools.clearCache();cacheInfo()});
    workAction(bar,loc('Clear model cache','モデル照合をクリア'),()=>{
      if(!confirm(loc('Clear cached model matches?','モデルの照合キャッシュを消去しますか？')))return;
      resourceGeneration++;clearTimeout(resourceTimer);clearTimeout(saveModelsTimer);saveModelsTimer=null;
      modelCache.clear();coverCache.clear();safePut('modelMatchesExactV2',null);cacheInfo();
    });
    workAction(bar,loc('Clear all thumbnails','サムネイルをすべて消去'),()=>{
      if(!confirm(loc('Delete all cached thumbnails?','全フォルダーのサムネイルキャッシュを消去しますか？')))return;
      runJob(async()=>{await ThumbCache.change({clearAll:true});$('jobStatus').textContent=loc('Thumbnails cleared','サムネイルを消去しました')},{pause:true});
    },'clearAllThumbs');
    maintenanceButtons.push('clearAllThumbs');
    return box;
  }
  return {config,init,settings,caches,cacheInfo,origin,record,copyDialog,syncNav,clearSearch,add,recent,query,lastQuery,canRestore,diskSession,nextFolder};
})();