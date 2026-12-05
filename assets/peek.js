const query=new URLSearchParams(location.search),name=query.get('name'),url='/peek-image/'+query.get('id');
document.querySelector('header').textContent=name;
const img=document.querySelector('img'),prompt=document.querySelector('pre');
img.src=url;img.onerror=()=>{img.alt=tr('プレビューを読み込めませんでした');};
if(/\.psd$/i.test(name))prompt.textContent=tr('PSDプレビュー');
else{
  const worker=new Worker('metadata.js');
  worker.onmessage=({data})=>{prompt.textContent=[data.positive,data.bbox?.length?BBoxView.promptText(data.bbox):''].filter(Boolean).join('\n\n')||data.error||tr('保存されたプロンプトはありません');worker.terminate();};
  worker.onerror=()=>{prompt.textContent=tr('生成情報を読み込めませんでした');worker.terminate();};worker.postMessage({name,url});
}
