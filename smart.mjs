// One bounded request per worker. Terminate to discard text and release the runtime.
export async function rank(query, strings, signal) {
  if (signal?.aborted) throw new DOMException('Cancelled','AbortError')
  if (typeof query!=='string'||!query.trim()||!Array.isArray(strings)||strings.length>100||
      !strings.every(s=>typeof s==='string')) throw new TypeError('Invalid search input')
  if (!strings.length) return []
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./semantic.mjs',import.meta.url),{type:'module'})
    const timer=setTimeout(()=>finish(new Error('Local search timed out')),120000)
    function finish(err,values){
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
      window.removeEventListener('pagehide',abort)
      worker.terminate()
      if(err) reject(err)
      else resolve(values)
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
