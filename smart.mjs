// Keep at most one idle model per page. Never hand a busy worker to another request.
let spare,expiry
function discard(){
  clearTimeout(expiry)
  spare?.terminate()
  spare=null
  window.removeEventListener('pagehide',discard)
}
function take(){
  const worker=spare
  spare=null
  discard()
  return worker??new Worker(new URL('./semantic.mjs',import.meta.url),{type:'module'})
}
function park(worker){
  discard()
  spare=worker
  expiry=setTimeout(discard,30000)
  window.addEventListener('pagehide',discard,{once:true})
}
export async function rank(query, strings, signal) {
  if (signal?.aborted) throw new DOMException('Cancelled','AbortError')
  if (typeof query!=='string'||!query.trim()||!Array.isArray(strings)||strings.length>100||
      !strings.every(s=>typeof s==='string')) throw new TypeError('Invalid search input')
  if (!strings.length) return []
  return new Promise((resolve,reject)=>{
    const worker=take()
    let settled=false
    const timer=setTimeout(()=>finish(new Error('Local search timed out')),120000)
    function finish(err,values){
      if(settled)return
      settled=true
      worker.onmessage=worker.onerror=worker.onmessageerror=null
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      window.removeEventListener('pagehide',abort)
      if(err){worker.terminate();reject(err)}
      else{park(worker);resolve(values);prepareOffline()}
    }
    function abort(){finish(new DOMException('Cancelled','AbortError'))}
    signal?.addEventListener('abort',abort,{once:true})
    window.addEventListener('pagehide',abort,{once:true})
    worker.onerror=worker.onmessageerror=()=>finish(new Error('Local model unavailable'))
    worker.onmessage=({data})=>{
      const scores=data?.scores
      if(!Array.isArray(scores)||scores.length!==strings.length||!scores.every(Number.isFinite))
        return finish(new Error('Local search unavailable'))
      finish(null,scores.map((score,index)=>({score,index})).sort((a,b)=>b.score-a.score))
    }
    try{worker.postMessage({query:query.trim().slice(0,400),texts:strings.map(s=>s.slice(0,400))})}
    catch(err){finish(err)}
  })
}


let preparing=false
async function prepareOffline(){
  if(preparing)return
  preparing=true
  try{await navigator.serviceWorker.register('/search-offline.js')}
  catch{preparing=false} // Online search still works without persistent storage.
}
