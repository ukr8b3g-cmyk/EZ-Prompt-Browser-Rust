(() => {
  const pending=new Map(), events=new Map();
  let seq=0;
  function invoke(name,...args){
    return new Promise((resolve,reject)=>{
      const id=++seq;pending.set(id,{resolve,reject});
      try{window.ipc.postMessage(JSON.stringify({id,name,args}));}
      catch(e){pending.delete(id);reject(e);}
    });
  }
  window.__ezReply=(id,ok,value)=>{
    const req=pending.get(id);if(!req)return;
    pending.delete(id);if(ok)req.resolve(value);else req.reject(new Error(String(value)));
  };
  window.__ezEvent=(name,value)=>events.get(name)?.(value);
  const api={};
  for(const n of 'collection batchInfo batchWrite batchTime shellItem opticalDrives indexDisc discs discFiles openFilePicker pickEditor pickViewBackground newFolder showFile folderCovers entryAction exploreDir zipSelection dragFiles cutFiles sendTargets sendFiles externalEdit removeImages systemOptions associate launchFile viewerSettings previewRename applyRename transferFiles openCompare resumeRename ackRename startup open children treeRoots pick stat isDir fullscreen copyText obsolete color catalogSearch catalogSave startRebuild endRebuild external reveal'.split(' '))api[n]=(...args)=>invoke(n,...args);
  for(const [key,event] of Object.entries({onMenuChoice:'menuChoice',onOpenImage:'openImage',onFullscreen:'fullscreenChanged'}))api[key]=fn=>events.set(event,fn);
  api.onBrowserDrop=fn=>events.set('browserDrop',fn);
  api.refreshChanged=(id,recursive)=>invoke('refreshChanged',id,recursive);
  api.saveBrowserDrop=(...args)=>invoke('saveBrowserDrop',...args);
  api.commandsMenu=async(items,x,y)=>{
    const id=await invoke('commandsMenu',items,Math.round(x*devicePixelRatio),Math.round(y*devicePixelRatio));
    if(id!==null)events.get('menuChoice')?.(id);
  };
  api.pathOf=file=>file.path||'';
  api.setSystemOption=async(k,v)=>{await invoke('setSystemOption',k,v);if(k==='language')location.reload();
    else if(k==='resident'||k==='alwaysOnTop')localStorage.setItem('ezWindowOption',JSON.stringify([k,v,crypto.randomUUID()]));};
  addEventListener('storage',e=>{
    if(e.key==='ezWindowOption')api.systemOptions().catch(console.error);
  });
  api.peek=(id,index)=>invoke('peek',id,index);
  api.endPeek=()=>invoke('endPeek');
  api.printImage=async(id,index)=>{
    const img=document.createElement('img');img.src='/image/'+id+'/'+index;img.id='rustPrintImage';img.hidden=true;
    document.body.append(img);try{await img.decode();window.print();}finally{img.remove();}
  };
  for(const name of ['keepModels','refreshModels','resolveModel','modelCover'])api[name]=(...args)=>window.ezModels[name](...args);
  window.desktop=Object.freeze(api);
  window.ezModelCall=(name,...args)=>invoke(name,...args);
})();
