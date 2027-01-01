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
 requireInput(source.size<=5242880,'Choose a file up to 5 MiB')
 const bytes=new Uint8Array(await source.slice(0,10).arrayBuffer())
 const gif=bytes.length===10&&/^GIF8[79]a/.test(String.fromCharCode(...bytes))
 requireInput(gif||(bytes[0]===137&&bytes[1]===80)||(bytes[0]===255&&bytes[1]===216),'Choose a valid PNG, JPEG or GIF.')
 const canvas=document.createElement('canvas')
 try{
   if(gif){
     const {g,analysis,tracks}=await trackGif(source,canvas,data,bytes)
     return await finishReport(db,data,start,canvas,g,analysis,tracks)
   }
   const image=await createImageBitmap(source)
   let g
   try{
     const scale=Math.min(1,1400/Math.max(image.width,image.height))
     canvas.width=Math.max(1,Math.round(image.width*scale))
     canvas.height=Math.max(1,Math.round(image.height*scale))
     g=canvas.getContext('2d')
     requireInput(g,'Image canvas unavailable. Try again with a smaller image.')
     g.fillStyle='white';g.fillRect(0,0,canvas.width,canvas.height);g.drawImage(image,0,0,canvas.width,canvas.height)
   }finally{image.close()}
   return await finishReport(db,data,start,canvas,g,detectRegions(canvas,g,data),{})
 }finally{
   // Release each backing store before the next file, including on analysis failure.
   canvas.width=canvas.height=0
 }
}
// Never send pixels to a remote OCR endpoint. Fetch the engine and English data on demand.
async function recognizeEnglish(canvas){
 const root=location.origin+'/ocr'
 let worker,timer,finished=false
 const recognize=async()=>{
   const {default:Tesseract}=await import('/ocr/tesseract.esm.min.js')
   if(finished)return
   worker=await Tesseract.createWorker('eng',1,{
     workerPath:root+'/worker.min.js',workerBlobURL:false,corePath:root+'/tesseract-core-lstm.wasm.js',
     langPath:root,cacheMethod:'none',errorHandler:()=>{}
   })
   if(finished){await worker.terminate();return}
   await worker.setParameters({tessedit_pageseg_mode:'6'})
   const result=await worker.recognize(canvas)
   return result.data.text.slice(0,5000)
 }
 try{
   return await Promise.race([recognize(),new Promise((_,reject)=>{timer=setTimeout(reject,30000)})])
 }catch{
   throw Error('Local OCR unavailable. Retry with English text reading switched off.')
 }finally{
   finished=true
   clearTimeout(timer)
   if(worker)await worker.terminate()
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
