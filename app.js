'use strict';
const $ = id => document.getElementById(id);
const el = (tag, text = '') => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
async function api(route = 'state', data) {
  const res = await fetch('/api/' + route, data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Unable to process request');
  return result;
}
function bind(control, action) {
  if (typeof control === 'string') control = $(control);
  control.onclick = async () => {
    control.disabled = true;
    $('status').textContent = 'Working…';
    try {
      const message = await action();
      $('status').textContent = typeof message === 'string' ? message : 'Updated';
    } catch (err) {
      $('status').textContent = err.message;
    } finally {
      control.disabled = false;
    }
  };
}
function button(text, action) {
  const b = el('button', text);
  b.className = 'minor';
  bind(b, action);
  return b;
}
function card(id, heading, text) {
  const item = el('article');
  item.append(el('h3', heading), el('p', text));
  $(id).append(item);
  return item;
}
function bytes(file) {
  if (file.size > 5242880) throw Error('Choose a file up to 5 MiB');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('File read failed'));
    reader.readAsDataURL(file);
  });
}
function save(name, content, type = 'text/plain') {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([content], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
let report;
// Filter loaded entries in place so the editor and its focus survive a search.
const quickIndex=new Map()
function indexEntry(node,id,terms,scope){
  quickIndex.set(node,{id:'#'+id,text:terms.join(' ').toLowerCase(),scope:String(scope)})
}
function applySearch(){
  const term=$('quickSearch').value.trim().toLowerCase()
  const scope=$('quickScope').value
  let matches=0
  for(const [node,item] of quickIndex){
    const found=/^#\d+$/.test(term)?item.id===term:item.text.includes(term)
    const show=found&&(!scope||item.scope===scope)
    node.style.display=show?'':'none'
    if(show)matches++
  }
  $('quickCount').textContent=(matches||!quickIndex.size)?matches+' of '+quickIndex.size+' reports':'No matching reports'
}
$('quickSearch').oninput=applySearch
$('quickScope').onchange=applySearch
$('quickReset').onclick=()=>{
  $('quickSearch').value=''
  $('quickScope').value=''
  applySearch()
  $('quickSearch').focus()
}
const recovering=typeof draftRead==='function'
let imageEpoch=0,imageQueue=Promise.resolve()
const thresholdDraft=()=>Number($('threshold').value)
function queueImage(mode,file,epoch){
  imageQueue=imageQueue.catch(()=>{}).then(()=>imageDraft(mode,file))
  imageQueue.then(()=>{if(epoch===imageEpoch)draftNotice(mode==='put'?'Image draft saved on this device.':'Image draft cleared.')},
    error=>{if(epoch===imageEpoch)draftNotice(error.message)})
  return imageQueue
}
function saveImageDraft(){
  if(!recovering)return
  const f=$('photo').files[0],epoch=++imageEpoch
  if($('keepImageDraft').checked&&f){
    if(f.size>5242880||!['image/png','image/jpeg','image/gif'].includes(f.type)){
      queueImage('delete',null,epoch);draftNotice('Choose a PNG, JPEG or GIF up to 5 MiB to save as a draft.');return
    }
    queueImage('put',f,epoch)
  }else queueImage('delete',null,epoch)
}
async function refresh() {
  const state = recovering?await api('manage'):await api();
  const selected=new Set()
  async function removeReports(ids){
    if(!confirm('Permanently delete reports '+ids.map(id=>'#'+id).join(', ')+' from this browser?'))return 'Deletion cancelled.'
    await api('deleteSelected',{ids,snapshot:state.snapshot})
    if(ids.includes(report?.id)){report=null;$('results').replaceChildren();resetView()}
    await refresh()
    return ids.length+' deleted.'
  }
  let remove
  if(recovering){
    $('deleteSelected')?.remove()
    remove=button('Delete selected reports',()=>removeReports([...selected]))
    remove.id='deleteSelected'
    remove.hidden=true
    $('history').before(remove)
  }
  $('ocr').disabled = !state.ocr;
  $('count').textContent = state.ocr?'OCR available':'Install Tesseract for OCR';
  quickIndex.clear()
  $('quickScope').hidden=!state.history.some(h=>Number.isFinite(h.threshold))
  $('history').replaceChildren();
  for (const h of state.history) {
    const size=Array.isArray(h.size)?h.size.join('x'):''
    const meta=Number.isFinite(h.threshold)?' · Threshold '+h.threshold:''
    const row=card('history','Report '+h.id,h.created+' UTC'+(size?' · '+size:'')+meta)
    indexEntry(row,h.id,[h.created,size,meta],!meta?'':h.threshold<145?'low':h.threshold>145?'high':'normal')
    if(recovering){
      const label=el('label'),check=el('input')
      check.type='checkbox'
      check.onchange=()=>{
        if(check.checked)selected.add(h.id)
        else selected.delete(h.id)
        remove.hidden=!selected.size
        remove.textContent='Delete selected reports ('+selected.size+')'
      }
      label.append(check,'Select report '+h.id)
      row.append(label)
    }
    row.append(button('View data',async ()=>show(await api('report',{id:h.id}))),
      button('Delete',async ()=>{
        if(recovering)return removeReports([h.id])
        await api('delete',{id:h.id});
        if (report?.id===h.id) { report=null; $('results').replaceChildren(); resetView(); }
        await refresh();
      }));
  }
  applySearch()
}
function attachInspector(preview,regions){
  const viewport=el('div'),tools=el('div'),factor=el('output')
  viewport.id='imageViewport'
  viewport.tabIndex=0
  viewport.setAttribute('role','region')
  viewport.setAttribute('aria-label','Annotated image. Scroll to inspect when zoomed.')
  viewport.style.cssText='overflow:auto;max-height:420px;width:100%;overscroll-behavior:contain'
  $('overlay').style.cssText='width:100%;min-width:0'
  preview.style.cssText='width:100%;max-width:none;max-height:none;height:auto'
  viewport.append(preview)
  tools.id='magnify'
  tools.style.cssText='display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px'
  const minus=el('button','Zoom out'),plus=el('button','Zoom in'),fit=el('button','Fit image')
  for(const btn of [minus,plus,fit])btn.className='minor'
  factor.setAttribute('aria-live','polite')
  tools.append(minus,factor,plus,fit)
  $('overlay').append(tools,viewport)
  let level=1
  function zoom(value,x,y){
    const w=viewport.clientWidth,h=viewport.clientHeight
    const cx=x??(viewport.scrollLeft+w/2)/(preview.clientWidth||1)
    const cy=y??(viewport.scrollTop+h/2)/(preview.clientHeight||1)
    level=Math.max(1,Math.min(8,value))
    // Cap the fitted height for portrait images while keeping zoom relative to fit.
    const ratio=preview.naturalWidth/preview.naturalHeight
    preview.style.width=ratio?'min('+level*100+'%, '+420*ratio*level+'px)':level*100+'%'
    preview.style.margin='0 auto'
    minus.disabled=level===1
    plus.disabled=level===8
    factor.textContent=level*100+'%'
    viewport.scrollLeft=cx*preview.clientWidth-w/2
    viewport.scrollTop=cy*preview.clientHeight-h/2
  }
  minus.onclick=()=>zoom(level/2)
  plus.onclick=()=>zoom(level*2)
  fit.onclick=()=>zoom(1,0,0)
  zoom(1,0,0)
  preview.addEventListener('load',()=>zoom(level,0,0),{once:true})
  return async index=>{
    await preview.decode()
    if(!preview.isConnected)return
    if($('overlay').hidden)$('toggle').click()
    const [x,y,w,h]=regions[index].box
    const width=preview.naturalWidth,height=preview.naturalHeight
    const base=Math.min(viewport.clientWidth,420*width/height)
    const target=Math.min(viewport.clientWidth*width/(base*w),420*width/(base*h))*.85
    zoom(2**Math.floor(Math.log2(target)),(x+w/2)/width,(y+h/2)/height)
    viewport.focus()
    viewport.scrollIntoView({block:'center'})
  }
}
function show(result) {
  const {image,...data}=result;
  report=data;
  $('results').replaceChildren();
  $('regionCount').textContent=(data.total??data.regions.length)+' regions · '+data.milliseconds+' ms';
  $('mode').textContent=image?'Annotated image':'Stored report';
  $('overlay').hidden=false;$('overlay').replaceChildren();
  $('sample').hidden=true;
  $('picture').hidden=true;
  $('toggle').disabled=!image;
  $('toggle').textContent='Show original';
  if(!image)$('overlay').append(el('small','Report data only · original image not stored'));
  let inspect
  if (image) {
    const preview = el('img');
    preview.src='data:image/png;base64,'+image;
    preview.alt='Annotated image';
    const download=el('a','Save annotated PNG');
    download.download='vision.png';
    download.href=preview.src;
    inspect=attachInspector(preview,data.regions)
    $('results').append(download);
    document.querySelector('.stage').getAnimations({subtree:true}).forEach(a=>{a.cancel();a.play()});
  }
  $('results').append(button('Export JSON',()=>save('report.json',JSON.stringify(data,null,2),'application/json')));
  card('results',(data.total??data.regions.length)+' regions · '+data.milliseconds+' ms',data.text||'No OCR text');
  if (Object.keys(data.tracks).length) card('results','Motion tracks',Object.keys(data.tracks).length+' tracks • green trails on the last frame');
  data.regions.forEach((r,i)=>{
    const [, ,width,height]=r.box
    const measured=Number.isFinite(r.area)&&width>0&&height>0
    const detail=measured?' · Area '+r.area+' px² · Box coverage '+(100*r.area/(width*height)).toFixed(1)+'%':''
    const region=card('results',(i+1)+' · '+r.label,'Bounds '+r.box.join(', ')+detail)
    if(inspect&&width>0&&height>0)region.append(button('Inspect region '+(i+1),()=>inspect(i)))
  });
}
// Choose the split with the greatest between-class variance (Otsu).
// Floor luminance so integer cutoffs agree with the analyzer's strict <.
function suggestThreshold(pixels){
  const hist=new Uint32Array(256)
  let sum=0
  for(let i=0;i<pixels.length;i+=4){
    const v=Math.floor(.299*pixels[i]+.587*pixels[i+1]+.114*pixels[i+2])
    hist[v]++
    sum+=v
  }
  const total=pixels.length/4
  let dark=0,partial=0,best=-1,first=0,last=0
  for(let t=1;t<=254;t++){
    dark+=hist[t-1]
    partial+=(t-1)*hist[t-1]
    if(!dark||dark===total)continue
    const delta=partial/dark-(sum-partial)/(total-dark)
    const score=dark*(total-dark)*delta*delta
    if(score>best){best=score;first=last=t}
    else if(score===best)last=t
  }
  return best<0?null:Math.round((first+last)/2)
}
if(recovering){
  const batch=el('details'),files=el('input'),results=el('ol'),progress=el('progress')
  batch.id='batch'
  files.type='file'
  files.multiple=true
  files.accept='image/png,image/jpeg'
  files.setAttribute('aria-label','Batch images')
  progress.hidden=true
  progress.setAttribute('aria-label','Images processed')
  const stop=el('button','Stop after current image'),download=el('button','Save batch JSON')
  const label=el('p')
  label.setAttribute('role','status')
  stop.hidden=download.hidden=true
  // Keep the download handler independent of the original File list.
  function prepareDownload(threshold,selected,rows){
    download.onclick=()=>save('vision-batch.json',JSON.stringify({threshold,selected,rows},null,2),'application/json')
    download.hidden=false
  }
  const start=button('Analyze batch',async()=>{
    const list=Array.from(files.files),threshold=thresholdDraft()
    if(!list.length||list.length>20)throw Error('Choose 1 to 20 images.')
    const rows=[]
    let retryFrom=-1
    const controller=new AbortController()
    stop.onclick=()=>{controller.abort();stop.disabled=true}
    download.onclick=null
    files.disabled=true
    stop.hidden=stop.disabled=progress.hidden=false
    download.hidden=true
    results.replaceChildren()
    progress.max=list.length
    progress.value=0
    const erase=$('eraseLocal')
    erase.disabled=true
    try{
      for(const file of list){
        if(controller.signal.aborted)break
        label.textContent='Analyzing '+(rows.length+1)+' of '+list.length+' · Threshold '+threshold
        const row={file:file.name}
        try{
          if(!['image/png','image/jpeg'].includes(file.type))throw Error('Choose PNG or JPEG.')
          const r=await api('analyze',{file,threshold,ocr:false,preview:false},controller.signal)
          Object.assign(row,{report:r.id,size:r.size,regions:r.total??r.regions.length})
        }catch(e){
          if(controller.signal.aborted&&e.name==='AbortError')break
          if(e.name==='QuotaExceededError')retryFrom=rows.length
          row.error=e.message||'Could not analyze image.'
        }
        rows.push(row)
        results.append(el('li',file.name+' · '+(row.error||'Report '+row.report+' · '+row.regions+' regions')))
        progress.value=rows.length
        if(retryFrom>=0)break
        await new Promise(resolve=>setTimeout(resolve,0))
      }
    }finally{
      erase.disabled=files.disabled=false
      stop.hidden=true
      stop.onclick=null
      files.value=''
      if(retryFrom>=0){
        const retry=new DataTransfer()
        for(const file of list.slice(retryFrom))retry.items.add(file)
        files.files=retry.files
      }
    }
    const saved=rows.filter(r=>r.report).length
    label.textContent=saved+' saved · '+(rows.length-saved)+' failed · '+(list.length-rows.length)+' skipped'
    if(retryFrom>=0)label.textContent+=' · Storage full. Unfinished images remain selected. Free space before retrying.'
    prepareDownload(threshold,list.length,rows)
    if(saved)await refresh()
    return label.textContent
  })
  batch.append(el('summary','Batch analysis'),el('p','Up to 20 PNG or JPEG images, 5 MiB each. All use the current threshold. Stopping skips queued images and finishes only an active analysis. Batch reports skip preview generation. Temporary canvases are released after each file. Single-image previews are released on replacement. Reports stay in this browser. Batch exports include file names.'),files,start,stop,progress,label,results,download)
  $('run').after(batch)
  const suggest=button('Suggest threshold',async()=>{
    const file=$('photo').files[0],before=thresholdDraft()
    const gif=file&&await imageHeader(file)
    const preview=file&&!gif&&decodedPreview(file)
    const source=file?(preview||await createImageBitmap(file)):$('sample')
    const canvas=el('canvas')
    try{
      const width=source.naturalWidth||source.width,height=source.naturalHeight||source.height
      const scale=Math.min(1,1400/Math.max(width,height))
      const w=canvas.width=Math.max(1,Math.round(width*scale))
      const h=canvas.height=Math.max(1,Math.round(height*scale))
      const g=canvas.getContext('2d')
      g.fillStyle='white'
      g.fillRect(0,0,w,h)
      g.drawImage(source,0,0,w,h)
      const value=suggestThreshold(g.getImageData(0,0,w,h).data)
      if(value===null)return 'No usable contrast. Adjust the threshold manually.'
      if(file!==$('photo').files[0]||thresholdDraft()!==before)return 'Input changed. Try again.'
      $('threshold').value=value
      $('threshold').dispatchEvent(new Event('input'))
      return 'Suggested '+value+' from image contrast. Adjust the slider or analyze to save a report.'
    }finally{
      canvas.width=canvas.height=0
      if(file&&!preview)source.close()
    }
  })
  suggest.id='suggestThreshold'
  $('threshold').parentElement.after(suggest)
}
bind('run',async ()=>{
  const f=$('photo').files[0],submittedThreshold=thresholdDraft(),epoch=imageEpoch;
  let data;
  if (f) {if(!recovering)data=await bytes(f)}
  else {
    const canvas=$('sample');
    canvas.width=720;canvas.height=360;
    const g=canvas.getContext('2d');
    g.fillStyle='white';g.fillRect(0,0,720,360);
    g.fillStyle='#192244';g.fillRect(62,48,178,140);g.beginPath();g.arc(485,117,78,0,Math.PI*2);g.fill();
    g.font='bold 54px sans-serif';g.fillText('VISION 2026',150,300);
    data=canvas.toDataURL().split(',')[1];
  }
  const payload=f&&recovering?{file:f}:{data}
  const result=await api('analyze',{...payload,threshold:submittedThreshold,ocr:$('ocr').checked})
  if($('photo').files[0]!==f){
    await refresh()
    return 'Input changed. Previous analysis saved in reports.'
  }
  show(result)
  if(recovering){
    const cleared=draftRemove('threshold',submittedThreshold)
    if(cleared&&imageEpoch===epoch&&$('photo').files[0]===f){
      $('keepImageDraft').checked=false
      try{await queueImage('delete',null,++imageEpoch)}catch{}
    }
  }
  await refresh();
});

refresh().catch(err => $('status').textContent = err.message);


const sample=$('sample').getContext('2d');
sample.fillStyle='white';sample.fillRect(0,0,720,360);
sample.fillStyle='#192244';sample.fillRect(62,48,178,140);sample.beginPath();sample.arc(485,117,78,0,Math.PI*2);sample.fill();
sample.font='bold 54px sans-serif';sample.fillText('VISION 2026',150,300);
$('threshold').oninput=()=>{
  $('value').value=$('threshold').value
  if(recovering)draftWrite('threshold',thresholdDraft())
};
if(recovering){
  const value=draftRead('threshold')
  if(Number.isInteger(value)&&value>=1&&value<=254){
    $('threshold').value=value;$('value').value=value;draftNotice('Threshold draft restored.')
  }
}
function resetView(){
  $('sample').hidden=Boolean($('photo').files.length);
  $('picture').hidden=!$('sample').hidden||!$('picture').hasAttribute('src');
  $('overlay').replaceChildren();$('overlay').hidden=false;
  $('mode').textContent=$('sample').hidden?'Selected input':'Sample input';
  $('toggle').disabled=true;$('toggle').textContent='Show original';
  $('regionCount').textContent='Geometry analysis';
}
// Keep one preview URL at a time. An earlier decode must never replace a later selection.
let previewURL=null,previewFile=null
function decodedPreview(file){
  const picture=$('picture')
  return file===previewFile&&picture.complete&&picture.naturalWidth?picture:null
}
function clearPreview(){
  previewFile=null
  const picture=$('picture')
  picture.hidden=true
  picture.removeAttribute('src')
  if(previewURL)URL.revokeObjectURL(previewURL)
  previewURL=null
}
async function previewSelection(){
  const file=$('photo').files[0]
  $('results').replaceChildren()
  resetView()
  clearPreview()
  if(!file){$('status').textContent='Ready';return}
  const picture=$('picture')
  if(file.size>5242880){
    $('mode').textContent='Preview unavailable'
    $('status').textContent='Choose a file up to 5 MiB'
    return
  }
  if(recovering){
    try{await imageHeader(file)}
    catch(error){
      if($('photo').files[0]!==file)return
      $('mode').textContent='Preview unavailable'
      $('status').textContent=error.message
      return
    }
    if($('photo').files[0]!==file)return
  }
  const url=previewURL=URL.createObjectURL(file)
  picture.src=url
  $('status').textContent='Loading preview…'
  try{
    await picture.decode()
    if(previewURL!==url)return
    previewFile=file
    if($('mode').textContent==='Selected input')picture.hidden=false
    if($('status').textContent==='Loading preview…')$('status').textContent='Ready'
  }catch{
    if(previewURL!==url)return
    clearPreview()
    $('mode').textContent='Preview unavailable'
    $('status').textContent='Could not preview this image. Choose a different file.'
  }
}
$('photo').onchange=()=>{
  saveImageDraft()
  return previewSelection()
}
$('toggle').onclick=()=>{
  const original=!$('overlay').hidden;
  $('overlay').hidden=original;
  $('sample').hidden=!original||Boolean($('photo').files.length);
  $('picture').hidden=!original||!$('photo').files.length;
  $('mode').textContent=original?'Source image':'Annotated image';
  $('toggle').textContent=original?'Show annotation':'Show original';
};

if(recovering){
  $('keepImageDraft').onchange=saveImageDraft
  $('discardDraft').onclick=async()=>{
    if(!draftRemove('threshold'))return

    $('threshold').value=145;$('value').value=145
    $('keepImageDraft').checked=false;$('photo').value=''
    clearPreview();$('results').replaceChildren();resetView()
    try{await queueImage('delete',null,++imageEpoch);draftNotice('Image and threshold draft discarded.')}catch{}
  }
  const epoch=imageEpoch
  imageDraft('read').then(async f=>{
    if(imageEpoch!==epoch||!f||!(f instanceof File)||f.size>5242880||!['image/png','image/jpeg','image/gif'].includes(f.type))return
    const transfer=new DataTransfer()
    transfer.items.add(f);$('photo').files=transfer.files;$('keepImageDraft').checked=true
    await previewSelection()
    if(imageEpoch!==epoch)return
    draftNotice(previewURL?'Unsubmitted image draft restored.':'Image draft unreadable. Reselect the original file.')
  }).catch(()=>draftNotice('Could not restore image draft. Reselect the original file.'))
}
