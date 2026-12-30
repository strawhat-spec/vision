'use strict'
const storageKey='vision.workspace.v1'
function requireInput(ok,message){if(!ok)throw Error(message)}
function localTime(){return new Date().toISOString().slice(0,19).replace('T',' ')}
async function api(route='state',data){
  const execute=async()=>{
    const raw=localStorage.getItem(storageKey)
    const db=raw?JSON.parse(raw):{reports:[],serial:0}
    const result=await processRequest(db,route,data)
    if(['state', 'report', 'metrics'].includes(route))return result
    const updated=JSON.stringify(db)
    if(updated!==raw){
      requireInput(updated.length<1800000,'Local storage limit reached. Export your work before clearing it.')
      localStorage.setItem(storageKey,updated)
    }
    return result
  }
  requireInput(navigator.locks,'Please use a browser with Web Locks over HTTPS.')
  return navigator.locks.request(storageKey,execute)
}
document.getElementById('eraseLocal').onclick=async()=>{
  if(confirm('Permanently clear this app’s saved data in this browser?')){
    await navigator.locks.request(storageKey,()=>localStorage.removeItem(storageKey))
    location.assign('/')
  }
}
addEventListener('storage',event=>{
  if(event.key===storageKey)document.getElementById('status').textContent='Data changed in another tab. Reload to see the latest version.'
})
async function processRequest(db,route,data){
 if(route==='state')return {ocr:false,history:db.reports.map(({id,created})=>({id,created}))}
 if(route==='metrics'){
   return data.ids.map(id=>{
     const r=db.reports.find(item=>item.id===Number(id))
     requireInput(r,'Report unavailable. Refresh the page.')
     const largestArea=r.regions.length&&r.regions.every(x=>Number.isFinite(x.area))
       ?r.regions.reduce((max,x)=>Math.max(max,x.area),0):null
     return {id:r.id,size:r.size,threshold:r.threshold,largestArea,regions:{length:r.total??r.regions.length}}
   })
 }
 if(route==='delete'){db.reports=db.reports.filter(r=>r.id!==data.id);return}
 if(route==='report'){
   const report=db.reports.find(r=>r.id===Number(data.id))
   requireInput(report,'Report not found. Reload to update the list.')
   return report
 }
 const start=performance.now()
 const bytes=Uint8Array.from(atob(data.data),c=>c.charCodeAt(0))
 requireInput((bytes[0]===137&&bytes[1]===80)||(bytes[0]===255&&bytes[1]===216),'Choose a valid PNG or JPEG.')
 const image=await createImageBitmap(new Blob([bytes]))
 const scale=Math.min(1,1400/Math.max(image.width,image.height))
 const canvas=document.createElement('canvas')
 const w=canvas.width=Math.max(1,Math.round(image.width*scale)),h=canvas.height=Math.max(1,Math.round(image.height*scale))
 const g=canvas.getContext('2d')
 g.fillStyle='white';g.fillRect(0,0,w,h);g.drawImage(image,0,0,w,h);image.close()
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
 g.lineWidth=2;g.strokeStyle='#e74029'
 for(const region of regions)g.strokeRect(...region.box)
 const report={id:++db.serial,created:localTime(),regions,total,threshold:data.threshold,size:[w,h],tracks:{},text:'Analysis at '+w+' × '+h+' px · Showing '+regions.length+' of '+total+' regions (20+ pixels)',milliseconds:Math.round(performance.now()-start)}
 db.reports.unshift(report)
 return {...report,image:canvas.toDataURL().split(',')[1]}
}
