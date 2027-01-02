// Dedicated worker. Only the model and vocabulary travel over the network.
import * as ort from './ort.wasm.min.mjs'
ort.env.wasm.numThreads=1
ort.env.wasm.wasmPaths=new URL('.',import.meta.url).href
const cache=new Map()
let session,vocab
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
      vocab=(await (await fetch('/tokenizer.json')).json()).model.vocab
      session=await ort.InferenceSession.create('/minilm.onnx',{executionProviders:['wasm']})
    }
    const q=await embed(query),scores=[]
    for(const text of texts){
      const vector=await embed(text)
      scores.push(vector.reduce((s,x,i)=>s+x*q[i],0))
    }
    self.postMessage({scores})
  }catch(e){self.postMessage({error:e.message})}
}
