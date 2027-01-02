'use strict'
const storageKey='vision.workspace.v1'
// Browser-only recovery; drafts are separate from submitted workspace data.
const draftPrefix=storageKey+'.draft.'
function draftNotice(message){
  const target=document.getElementById('draftStatus')||document.getElementById('status')
  if(target)target.textContent=message
}
// Compare the exact saved value last loaded by this editor, separately per draft.
const draftBaseline=new Map()
function draftRead(key){
  try{
    const raw=localStorage.getItem(draftPrefix+key)
    const value=JSON.parse(raw)
    draftBaseline.set(key,raw)
    return value
  }catch{draftNotice('Draft storage unavailable.');return null}
}
function draftCurrent(key){
  if(draftBaseline.has(key)&&localStorage.getItem(draftPrefix+key)===draftBaseline.get(key))return true
  draftNotice('Draft changed in another tab or storage is unavailable. Copy your edits before reloading. Your changes here were not saved.')
  return false
}
function draftWrite(key,value){
  try{
    const raw=JSON.stringify(value)
    if(raw.length>1200000)throw Error('Draft too large')
    if(!draftCurrent(key))return false
    localStorage.setItem(draftPrefix+key,raw)
    draftBaseline.set(key,raw)
    draftNotice('Unsubmitted draft saved on this device.')
    return true
  }catch{draftNotice('Latest draft not saved. Copy your input before leaving.');return false}
}
function draftRemove(key,expected){
  try{
    if(!draftCurrent(key))return false
    const raw=draftBaseline.get(key)
    if(expected!==undefined&&raw!==null&&raw!==JSON.stringify(expected))return false
    localStorage.removeItem(draftPrefix+key)
    draftBaseline.set(key,null)
    return true
  }catch{draftNotice('Could not clear draft storage.');return false}
}
function draftClear(){
  for(const key of Object.keys(localStorage))if(key.startsWith(draftPrefix))localStorage.removeItem(key)
}
// Store a selected image only when the user explicitly opts in.
// A File is kept in IndexedDB rather than base64 localStorage.
let imageRevision=null
function imageDraft(mode,file){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('vision-image-draft',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('draft')
    req.onerror=()=>reject(Error('Image draft storage unavailable.'))
    req.onsuccess=()=>{
      const db=req.result
      const tx=db.transaction('draft',mode==='read'?'readonly':'readwrite'),store=tx.objectStore('draft')
      const version=store.get('revision')
      let image,conflict=false,next
      version.onsuccess=()=>{
        next=version.result??null
        if(mode==='read'){image=store.get('image');return}
        if(mode!=='clear'&&next!==imageRevision){conflict=true;tx.abort();return}
        if(mode==='put')store.put(file,'image')
        else store.delete('image')
        next=crypto.randomUUID()
        store.put(next,'revision')
      }
      tx.oncomplete=()=>{db.close();imageRevision=next;resolve(image?.result)}
      tx.onabort=()=>{db.close();reject(Error(conflict?'Image draft changed in another tab. Reload before editing it.':'Image draft storage unavailable. Keep the original file.'))}
    }
  })
}
function requireInput(ok,message){if(!ok)throw Error(message)}
function localTime(){return new Date().toISOString().slice(0,19).replace('T',' ')}
async function api(route='state',data,signal){
  // Read the last committed snapshot while another tab is decoding or running OCR.
  // Writers still serialize storage changes, including deletion's snapshot check.
  const readOnly=['state','report','metrics','manage'].includes(route)
  const execute=async()=>{
    const raw=localStorage.getItem(storageKey)
    const db=raw?JSON.parse(raw):{reports:[],serial:0}
    if(route==='manage')return {...await processRequest(db,'state'),snapshot:raw}
    if(route==='deleteSelected'){
      requireInput(data.snapshot===raw,'History changed. Reload before deleting reports.')
      const ids=new Set(data.ids)
      requireInput(ids.size>0&&db.reports.filter(r=>ids.has(r.id)).length===ids.size,'Select existing reports.')
      db.reports=db.reports.filter(r=>!ids.has(r.id))
    }
    const result=route==='deleteSelected'?null:await processRequest(db,route,data)
    if(readOnly)return result
    const updated=JSON.stringify(db)
    if(updated!==raw){
      try{
        if(updated.length>=1800000)throw new DOMException('Workspace full','QuotaExceededError')
        localStorage.setItem(storageKey,updated)
        dispatchEvent(new Event('workspace-saved'))
      }catch(error){
        if(error.name!=='QuotaExceededError')throw error
        throw new DOMException('Storage full. Export saved reports before freeing space.','QuotaExceededError')
      }
    }
    return result
  }
  if(readOnly)return execute()
  requireInput(navigator.locks,'Please use a browser with Web Locks over HTTPS.')
  // Stop queued work only. An active analysis finishes its atomic save.
  return navigator.locks.request(storageKey,{signal},execute)
}
document.getElementById('eraseLocal').onclick=async()=>{
  if(confirm('Permanently clear this app’s saved data in this browser?')){
    try{
      await navigator.locks.request(storageKey,async()=>{await imageDraft('clear');localStorage.removeItem(storageKey);draftClear()})
    }catch(e){draftNotice(e.message);return}
    location.assign('/')
  }
}
addEventListener('storage',event=>{
  if(event.key===storageKey)document.getElementById('status').textContent='Data changed in another tab. Reload to see the latest version.'
})
// Check dimensions before preview or analysis allocates a decoded image.
const checkedHeaders=new WeakMap()
async function imageHeader(file){
 // Blobs are immutable. Share concurrent checks without retaining a selected file.
 if(!checkedHeaders.has(file)){
   checkedHeaders.set(file,readImageHeader(file).catch(error=>{
     checkedHeaders.delete(file)
     throw error
   }))
 }
 return checkedHeaders.get(file)
}
async function readImageHeader(file){
 requireInput(file.size<=5242880,'Choose a file up to 5 MiB')
 const header=new Uint8Array(await file.slice(0,24).arrayBuffer())
 const view=new DataView(header.buffer)
 if(header.length>=10&&/^GIF8[79]a/.test(String.fromCharCode(...header))){
   requireInput(view.getUint16(6,true)*view.getUint16(8,true)<=900000,'Use a GIF up to 0.9 megapixels per frame.')
   return header
 }
 let w,h
 if(header.length===24&&view.getUint32(0)===0x89504e47){
   w=view.getUint32(16);h=view.getUint32(20)
 }else if(header.length>=2&&view.getUint16(0)===0xffd8){
   // JPEG metadata may precede the frame header. Skip length-delimited segments.
   // Skip large metadata blocks without buffering the full compressed image.
   let pos=2,base=0,jpeg=view
   while(pos+4<=file.size){
     if(pos+10>base+jpeg.byteLength){
       base=pos
       jpeg=new DataView(await file.slice(base,base+16384).arrayBuffer())
     }
     const offset=pos-base
     if(jpeg.getUint8(offset)!==255)break
     const marker=jpeg.getUint8(offset+1)
     if(marker===255){pos++;continue}
     pos+=2
     const length=jpeg.getUint16(offset+2)
     if(length<2||pos+length>file.size||marker===0xda)break
     if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)&&length>=7){
       h=jpeg.getUint16(offset+5);w=jpeg.getUint16(offset+7)
       break
     }
     pos+=length
   }
 }
 requireInput(w&&h,'Could not preview this image. Choose a valid PNG, JPEG or GIF.')
 requireInput(w*h<=12000000,'Use an image up to 12 megapixels.')
 return null
}
async function processRequest(db,route,data){
 if(route==='state')return {ocr:true,history:db.reports.map(({id,created,threshold,size,total,regions})=>({id,created,threshold,size,total:total??regions.length}))}
 if(route==='metrics'){
   return data.ids.map(id=>{
     const r=db.reports.find(item=>item.id===Number(id))
     requireInput(r,'Report unavailable. Refresh the page.')
     const largestArea=r.regions.length&&r.regions.every(x=>Number.isFinite(x.area))
       ?r.regions.reduce((max,x)=>Math.max(max,x.area),0):null
     return {id:r.id,size:r.size,threshold:r.threshold,largestArea,regions:{length:r.total??r.regions.length},
       outlines:r.regions.slice(0,100).map(({area,box})=>({area,box}))}
   })
 }
 if(route==='delete'){db.reports=db.reports.filter(r=>r.id!==data.id);return}
 if(route==='report'){
   const report=db.reports.find(r=>r.id===Number(data.id))
   requireInput(report,'Report not found. Reload to update the list.')
   return report
 }
 const start=performance.now()
 // Batch files are already Blobs. Avoid creating base64 strings and copying the full image.
 const source=data.file??new Blob([Uint8Array.from(atob(data.data),c=>c.charCodeAt(0))])
 const bytes=await imageHeader(source)
 const canvas=document.createElement('canvas')
 try{
   if(bytes){
     const {g,analysis,tracks}=await trackGif(source,canvas,data,bytes)
     return await finishReport(db,data,start,canvas,g,analysis,tracks)
   }
   // Reuse the selected still image at its EXIF-oriented intrinsic dimensions.
   const preview=typeof decodedPreview==='function'&&decodedPreview(source)
   const image=preview||await createImageBitmap(source)
   let g
   try{
     const width=image.naturalWidth||image.width,height=image.naturalHeight||image.height
     const scale=Math.min(1,1400/Math.max(width,height))
     canvas.width=Math.max(1,Math.round(width*scale))
     canvas.height=Math.max(1,Math.round(height*scale))
     g=canvas.getContext('2d')
     requireInput(g,'Image canvas unavailable. Try again with a smaller image.')
     g.fillStyle='white';g.fillRect(0,0,canvas.width,canvas.height);g.drawImage(image,0,0,canvas.width,canvas.height)
   }finally{if(!preview)image.close()}
   return await finishReport(db,data,start,canvas,g,detectRegions(canvas,g,data),{})
 }finally{
   // Release each backing store before the next file, including on analysis failure.
   canvas.width=canvas.height=0
 }
}
// Never send pixels to a remote OCR endpoint. Fetch the engine and English data on demand.
async function recognizeEnglish(canvas){
 let worker,timer
 try{
   worker=new Worker('/ocr/session.js',{type:'module'})
   return await new Promise((resolve,reject)=>{
     timer=setTimeout(reject,30000)
     worker.onerror=event=>{event.preventDefault();reject()}
     worker.onmessageerror=()=>reject()
     worker.onmessage=({data})=>typeof data.text==='string'?resolve(data.text):reject()
     canvas.toBlob(blob=>{
       if(!blob)return reject()
       if(worker)worker.postMessage(blob)
     })
   })
 }catch{
   throw Error('Local OCR unavailable. Check your connection and retry, or switch off English text reading.')
 }finally{
   clearTimeout(timer)
   worker?.terminate()
   worker=null
 }
}
async function trackGif(source,canvas,data,header){
 requireInput(typeof ImageDecoder!=='undefined'&&await ImageDecoder.isTypeSupported('image/gif'),'GIF tracking needs a browser with ImageDecoder support.')
 const dimensions=new DataView(header.buffer)
 const w=dimensions.getUint16(6,true),h=dimensions.getUint16(8,true)
 requireInput(w&&h&&w*h<=900000,'Use a GIF up to 0.9 megapixels per frame.')
 const decoder=new ImageDecoder({type:'image/gif',data:await source.arrayBuffer(),preferAnimation:true})
 try{
   await decoder.tracks.ready
   const count=decoder.tracks.selectedTrack.frameCount
   requireInput(count>0&&count<=24,'Use a GIF with 1 to 24 frames.')
   canvas.width=w;canvas.height=h
   const g=canvas.getContext('2d')
   const tracks={}
   let previous=new Map(),serial=0,analysis
   for(let i=0;i<count;i++){
     const {image}=await decoder.decode({frameIndex:i})
     try{
       g.fillStyle='white';g.fillRect(0,0,w,h);g.drawImage(image,0,0)
     }finally{image.close()}
     analysis=detectRegions(canvas,g,data)
     const next=new Map()
     for(const {box:[x,y,width,height]} of analysis.regions){
       const cx=x+Math.floor(width/2),cy=y+Math.floor(height/2)
       let id,best=Infinity
       for(const [key,[px,py]] of previous){
         const distance=Math.hypot(cx-px,cy-py)
         if(distance<=65&&distance<best){id=key;best=distance}
       }
       if(id===undefined){id=++serial;tracks[id]=[]}
       else previous.delete(id)
       tracks[id].push([i,cx,cy])
       next.set(id,[cx,cy])
     }
     previous=next
   }
   return {g,analysis,tracks}
 }finally{decoder.close()}
}
function detectRegions(canvas,g,data){
 const {width:w,height:h}=canvas
 const pixels=g.getImageData(0,0,w,h).data,mask=new Uint8Array(w*h),queue=new Uint32Array(w*h)
 for(let i=0;i<mask.length;i++)mask[i]=(.299*pixels[4*i]+.587*pixels[4*i+1]+.114*pixels[4*i+2])<data.threshold
 // Keep the largest 100 regions in stable area order while scanning.
 const regions=[]
 let total=0
 function push(q,tail){if(mask[q]){mask[q]=0;queue[tail++]=q}return tail}
 for(let i=0;i<mask.length;i++){
   if(!mask[i])continue
   let tail=push(i,0),l=w,t=h,r=0,b=0
   for(let j=0;j<tail;j++){
     const p=queue[j],x=p%w,y=Math.floor(p/w)
     l=Math.min(x,l);t=Math.min(y,t);r=Math.max(x,r);b=Math.max(y,b)
     if(x)tail=push(p-1,tail)
     if(x<w-1)tail=push(p+1,tail)
     if(y)tail=push(p-w,tail)
     if(y<h-1)tail=push(p+w,tail)
   }
   if(tail<20)continue
   total++
   if(regions.length===100&&tail<=regions[99].area)continue
   let lo=0,hi=regions.length
   while(lo<hi){
     const mid=(lo+hi)>>>1
     if(regions[mid].area>=tail)lo=mid+1
     else hi=mid
   }
   if(regions.length===100)regions.pop()
   const width=r-l+1,height=b-t+1,fill=tail/(width*height)
   regions.splice(lo,0,{box:[l,t,width,height],area:tail,label:fill>.94?'Rectangular':fill>.72&&fill<.84?'Oval-like':'Irregular'})
 }
 return {regions,total}
}
async function finishReport(db,data,start,canvas,g,{regions,total},tracks){
 const {width:w,height:h}=canvas
 const recognized=data.ocr?await recognizeEnglish(canvas):''
 const report={id:++db.serial,created:localTime(),regions,total,threshold:data.threshold,size:[w,h],tracks,text:data.ocr?recognized:'Analysis at '+w+' × '+h+' px · Showing '+regions.length+' of '+total+' regions (20+ pixels)',milliseconds:Math.round(performance.now()-start)}
 db.reports.unshift(report)
 if(data.preview===false)return report
 g.lineWidth=2;g.strokeStyle='#e74029'
 for(const region of regions)g.strokeRect(...region.box)
 g.strokeStyle='#008442'
 for(const points of Object.values(tracks)){
   g.beginPath()
   for(const [,x,y] of points)g.lineTo(x,y)
   g.stroke()
 }
 return {...report,image:canvas.toDataURL().split(',')[1]}
}

// Search saved passages on demand. Keep the normal history filter independent.
function installSemanticSearch(){
 const quick=document.getElementById('quickSearch')
 if(!quick)return
 const node=(tag,text='')=>{
   const el=document.createElement(tag)
   el.textContent=text
   return el
 }
 const panel=node('details'),field=node('input'),label=node('label','Find text in saved reports')
 panel.id='semanticSearch'
 field.type='search'
 field.maxLength=400
 field.autocomplete='off'
 field.placeholder='e.g. travel receipts'
 label.append(field)
 const start=node('button','Search by meaning'),stop=node('button','Cancel search')
 start.type=stop.type='button'
 stop.className='minor'
 stop.hidden=true
 const status=node('p'),results=node('ol')
 status.setAttribute('role','status')
 results.setAttribute('aria-label','Closest saved passages')
 panel.append(node('summary','Search by meaning'),node('p','Search up to 100 passages from recent reports with text. First use downloads about 34 MB. Your search and saved data stay on this device.'),label,start,stop,status,results)
 quick.before(panel)
 function* passages(item){
   const text=item.text?.trim()
   if(!text||/^Analysis at \d+ × \d+ px · Showing /.test(text))return
   for(let i=0;i<text.length;){
     let end=Math.min(i+400,text.length)
     if(end<text.length){
       const cut=Math.max(text.lastIndexOf('\n',end-1),text.lastIndexOf(' ',end-1))
       if(cut>i+260)end=cut+1
     }
     const passage=text.slice(i,end).trim()
     i=end
     if(passage)yield {id:item.id,title:'Report #'+item.id+' · '+item.created,text:passage}
   }
 }
 function collect(db){
   const rows=[]
   // Give recent entries a first pass before taking more text from a long entry.
   let sources=(db.reports||[]).slice(0,100).map(passages)
   while(sources.length&&rows.length<100){
     const next=[]
     for(const source of sources){
       const step=source.next()
       if(step.done)continue
       rows.push(step.value)
       if(rows.length===100)break
       next.push(source)
     }
     sources=next
   }
   return rows
 }
 let active=null
 function clear(message=''){
   active?.abort()
   active=null
   results.replaceChildren()
   status.textContent=message
   start.disabled=false
   stop.hidden=true
 }
 function changed(){
   if(active||results.childElementCount)clear('History changed. Search again for current results.')
 }
 addEventListener('storage',event=>{
   if(event.key===storageKey||event.key===null)changed()
 })
 addEventListener('workspace-saved',changed)
 addEventListener('pagehide',()=>clear())
 field.oninput=()=>clear()
 field.onkeydown=event=>{
   if(event.isComposing)return
   if(event.key==='Enter'){event.preventDefault();start.click()}
   if(event.key==='Escape'&&active){event.preventDefault();stop.click()}
 }
 stop.onclick=()=>{clear('Search cancelled.');field.focus()}
 panel.ontoggle=()=>{if(!panel.open)clear()}
 start.onclick=async()=>{
   clear()
   const query=field.value.trim()
   if(!query){status.textContent='Enter a search phrase.';field.focus();return}
   const task=new AbortController()
   active=task
   try{
     const raw=localStorage.getItem(storageKey)
     const rows=collect(JSON.parse(raw)||{})
     if(!rows.length){status.textContent='No saved text yet. Analyze an image with English text reading enabled.';return}
     start.disabled=true
     stop.hidden=false
     status.textContent='Loading local search and comparing passages…'
     const {rank}=await import('/smart.mjs')
     if(task.signal.aborted)return
     const matches=await rank(query,rows.map(row=>row.text),task.signal)
     if(task.signal.aborted)return
     if(localStorage.getItem(storageKey)!==raw){changed();return}
     const types=[
       ['Receipt or invoice','Receipt, invoice, payment, item price, subtotal, tax and total amount due'],
       ['Travel','Flight ticket, train journey, departure, destination, boarding pass'],
       ['Study notes','Course textbook, exam questions, chapter notes and lecture'],
       ['Service report','Repair, mechanic, service inspection and maintenance work']
     ]
     let category='Unclear'
     try{
       const [first,next]=await rank(rows[matches[0].index].text,types.map(t=>t[1]),task.signal)
       if(first.score>=.33&&first.score-next.score>=.06)category=types[first.index][0]
     }catch{ /* Keep the original results if classification fails. */ }
     if(task.signal.aborted)return
     if(localStorage.getItem(storageKey)!==raw){changed();return}
     for(const {index} of matches.slice(0,5)){
       const {id,title,text}=rows[index]
       const li=node('li'),show=node('button','Filter to report #'+id)
       show.type='button'
       show.className='minor'
       show.onclick=async()=>{
         try{
           await refresh()
           if(!li.isConnected)return
           if(localStorage.getItem(storageKey)!==raw){changed();return}
           document.getElementById('quickScope').value=''
           quick.value='#'+id
           quick.dispatchEvent(new Event('input'))
           quick.focus()
         }catch{clear('Cannot open this entry. Refresh the page.')}
       }
       li.append(node('strong',title),node('p',text),show)
       if(index===matches[0].index)li.append(node('small','Suggested OCR category · '+category))
       results.append(li)
     }
     status.textContent='Compared '+rows.length+' passages. Closest results may be unrelated.'
   }catch{
     if(!task.signal.aborted)clear('Search unavailable. Check your connection and retry, or use the standard filter.')
   }finally{
     if(active===task){
       active=null
       start.disabled=false
       stop.hidden=true
     }
   }
 }
}
installSemanticSearch()
