// Dedicated worker. Only the model and vocabulary travel over the network.
import * as ort from './ort.wasm.min.mjs'
ort.env.wasm.numThreads=1
ort.env.wasm.wasmPaths=new URL('.',import.meta.url).href
const cache=new Map()
let session,vocab

// Verify the self-hosted Xenova/all-MiniLM-L6-v2 assets before inference.
// A partial download or stale tokenizer must never produce plausible scores.
async function asset(path,digest){
  async function verified(response){
    if(!response.ok)throw Error('Model download failed.')
    const bytes=await response.arrayBuffer()
    const hash=await crypto.subtle.digest('SHA-256',bytes)
    const actual=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
    if(actual!==digest)throw Error('Model verification failed.')
    return new Uint8Array(bytes)
  }
  let disk
  try{
    disk=await caches.open('minilm-data-v1')
    const stored=await disk.match(path)
    if(stored)return await verified(stored)
  }catch{
    try{await disk?.delete(path)}catch{}
  }
  const bytes=await verified(await fetch(path,{cache:'no-cache',credentials:'omit'}))
  // Storage is optional. Only pinned public bytes reach the disk cache.
  try{await disk?.put(path,new Response(bytes))}catch{}
  return bytes
}
function tokenize(text){
  const tokens=[101]
  const basic=text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+|[^\s]/gu)||[]
  for(const word of basic){
    let i=0,parts=[]
    while(i<word.length){
      let j=Math.min(word.length,i+100),id
      while(j>i){
        const sub=(i?'##':'')+word.slice(i,j)
        if(Object.hasOwn(vocab,sub)){id=vocab[sub];break}
        j--
      }
      if(!id){parts=[100];break}
      parts.push(id);i=j
    }
    tokens.push(...parts)
    if(tokens.length>=255)break
  }
  return tokens.slice(0,255).concat(102)
}
async function embed(text){
  if(cache.has(text))return cache.get(text)
  const ids=tokenize(text),n=ids.length
  const tensor=a=>new ort.Tensor('int64',BigInt64Array.from(a,BigInt),[1,n])
  const result=await session.run({input_ids:tensor(ids),attention_mask:tensor(ids.map(()=>1)),token_type_ids:tensor(ids.map(()=>0))})
  const data=result.last_hidden_state.data
  const vector=new Float32Array(384)
  for(let i=0;i<data.length;i++)vector[i%384]+=data[i]
  const norm=Math.hypot(...vector)||1
  for(let i=0;i<vector.length;i++)vector[i]/=norm
  if(cache.size>=128)cache.delete(cache.keys().next().value)
  cache.set(text,vector)
  return vector
}
self.onmessage=async({data:{query,texts}})=>{
  try{
    if(!session){
      const [tokens,model]=await Promise.all([
        asset('/tokenizer.json','da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'),
        asset('/minilm.onnx','afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1')
      ])
      vocab=JSON.parse(new TextDecoder().decode(tokens)).model.vocab
      session=await ort.InferenceSession.create(model,{executionProviders:['wasm']})
    }
    const q=await embed(query),scores=[]
    for(const text of texts){
      const vector=await embed(text)
      scores.push(vector.reduce((s,x,i)=>s+x*q[i],0))
    }
    cache.clear() // Retain the model, not the previous search text.
    self.postMessage({scores})
  }catch(e){self.postMessage({error:e.message})}
}
