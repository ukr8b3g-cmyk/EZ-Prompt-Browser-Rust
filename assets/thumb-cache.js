'use strict';
const ThumbCache=(()=>{
  const GiB=1024**3, defaultLimit=2*GiB;
  const result=req=>new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
  const finished=tx=>new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error||Error('保存を中断しました'));});
  function describe(record){
    const file=JSON.parse(record.key)[0],at=file.lastIndexOf('\\');
    return {key:record.key,folder:file.slice(0,at+(/^[a-z]:\\/i.test(file)&&at===2?1:0)),bytes:record.blob.size,time:record.time};
  }
  let pending;
  function open(){
    if(pending)return pending;
    pending=new Promise((ok,fail)=>{
      const req=indexedDB.open('ez-thumbnail-v1',2);
      req.onupgradeneeded=event=>{
        const db=req.result,tx=req.transaction;
        const thumbs=event.oldVersion?tx.objectStore('thumbs'):db.createObjectStore('thumbs',{keyPath:'key'});
        const entries=db.createObjectStore('entries',{keyPath:'key'});
        entries.createIndex('folder','folder');entries.createIndex('time','time');
        const totals=db.createObjectStore('totals',{keyPath:'folder'}),settings=db.createObjectStore('settings');
        settings.put(defaultLimit,'limit');
        const groups=new Map(),cursor=thumbs.openCursor();let bytes=0;
        cursor.onsuccess=()=>{
          const c=cursor.result;
          if(!c){
            const finish=()=>{for(const group of groups.values())if(group.count)totals.put(group);settings.put(bytes,'bytes');};
            if(bytes<=defaultLimit){finish();return;}
            const oldest=entries.index('time').openCursor();
            oldest.onsuccess=()=>{
              const cursor=oldest.result;
              if(!cursor||bytes<=defaultLimit){finish();return;}
              const entry=cursor.value,group=groups.get(entry.folder);
              group.count--;group.bytes-=entry.bytes;bytes-=entry.bytes;
              thumbs.delete(entry.key);cursor.delete();cursor.continue();
            };
            return;
          }
          const entry=describe(c.value);
          // Older PSD thumbnails were built from a composite without its ICC profile.
          if(/\.psd$/i.test(JSON.parse(entry.key)[0]))c.delete();
          else{
            entries.put(entry);const g=groups.get(entry.folder)||{folder:entry.folder,count:0,bytes:0};
            g.count++;g.bytes+=entry.bytes;groups.set(entry.folder,g);bytes+=entry.bytes;
          }
          c.continue();
        };
      };
      req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();pending=null;};ok(req.result);};
      req.onerror=()=>{pending=null;fail(req.error);};
    });
    return pending;
  }
  async function read(store,fn){
    const db=await open();return result(fn(db.transaction(store).objectStore(store)));
  }
  async function change({record,keys,folder,limit,clearAll=false}){
    const db=await open(),tx=db.transaction(['thumbs','entries','totals','settings'],'readwrite');
    const done=finished(tx);
    const thumbs=tx.objectStore('thumbs'),entries=tx.objectStore('entries'),totals=tx.objectStore('totals'),settings=tx.objectStore('settings');
    try{
      if(clearAll){
        thumbs.clear();entries.clear();totals.clear();settings.put(0,'bytes');
        await done;return true;
      }
      let used=await result(settings.get('bytes'))||0;
      const budget=limit??await result(settings.get('limit')),changes=new Map();
      function adjust(e,sign){
        const g=changes.get(e.folder)||{count:0,bytes:0};
        g.count+=sign;g.bytes+=sign*e.bytes;used+=sign*e.bytes;changes.set(e.folder,g);
      }
      function remove(e){thumbs.delete(e.key);entries.delete(e.key);adjust(e,-1);}
      function walk(index,range,keepGoing){
        return new Promise((ok,fail)=>{
          const req=index.openCursor(range);req.onerror=()=>fail(req.error);
          req.onsuccess=()=>{const c=req.result;if(!c||!keepGoing()){ok();return;}remove(c.value);c.continue();};
        });
      }
      if(limit!==undefined){
        if(!Number.isSafeInteger(limit)||limit<=0)throw Error('正の容量を指定してください');
        settings.put(limit,'limit');
      }
      if(folder!==undefined)await walk(entries.index('folder'),IDBKeyRange.only(folder),()=>true);
      if(keys)for(const key of keys){const e=await result(entries.get(key));if(e)remove(e);}
      if(record && record.blob.size<=budget){
        const old=await result(entries.get(record.key));if(old)adjust(old,-1);
        const e=describe(record);entries.put(e);thumbs.put(record);adjust(e,1);
      }
      if(used>budget)await walk(entries.index('time'),null,()=>used>budget);
      for(const [dir,delta] of changes){
        const g=await result(totals.get(dir))||{folder:dir,count:0,bytes:0};
        g.count+=delta.count;g.bytes+=delta.bytes;
        if(g.count)totals.put(g);else totals.delete(dir);
      }
      settings.put(used,'bytes');
      await done;
      return !record || record.blob.size<=budget;
    }catch(e){try{tx.abort();}catch{}await done.catch(()=>{});throw e;}
  }
  async function summary(){
    const db=await open(),tx=db.transaction(['settings','totals']);
    const [groups,limit]=await Promise.all([result(tx.objectStore('totals').getAll()),result(tx.objectStore('settings').get('limit'))]);
    return {groups,limit};
  }
  return {GiB,summary,change,get:key=>read('thumbs',s=>s.get(key)),keys:(after,count)=>read('entries',s=>s.getAllKeys(after?IDBKeyRange.lowerBound(after,true):null,count))};
})();
