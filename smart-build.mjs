// Download pinned data archives without installation scripts. Verify extracted bytes.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const model='package/data/Xenova/all-MiniLM-L6-v2/'
const sources=[
  ['@ryanstark24/sfgraph-models@1.10.0',{
    'minilm.onnx':model+'onnx/model_quantized.onnx',
    'tokenizer.json':model+'tokenizer.json',
    'model-license.txt':'package/THIRD_PARTY_LICENSES/all-MiniLM-L6-v2/LICENSE',
    'model-notice.txt':'package/NOTICE','package-license.txt':'package/LICENSE'
  }],
  ['onnxruntime-web@1.22.0',Object.fromEntries(['ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm'].map(name=>[name,'package/dist/'+name]))]
]
const integrity={
  "minilm.onnx": "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
  "model-license.txt": "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  "model-notice.txt": "d98f2f083fd14f20da5bf9c45a1c8e5cebc71563ca6e17a8b34f2b415a9d644d",
  "ort-wasm-simd-threaded.mjs": "30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8",
  "ort-wasm-simd-threaded.wasm": "71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4",
  "ort.wasm.min.mjs": "6ef726f355b791129f7ddf3f62e7877a16b9b777abe87004b8ab306e6b9cf265",
  "package-license.txt": "75fd75a1f75397954d968909bbeac27a73cacca114c1473caf9e9864bdb0787a",
  "tokenizer.json": "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0"
}
export function addSearch(digest){
  const tmp=mkdtempSync(join(tmpdir(),'local-model-'))
  const cache=process.env.MINILM_ASSETS
  function include(name,bytes){
    digest?.update(name).update(bytes)
    writeFileSync((digest?'public/':'dist/')+name,bytes)
  }
  try{
    for(const [pkg,files] of sources){
      let archive
      if(!cache)archive=execFileSync('npm',['pack','--ignore-scripts','--prefer-offline','--silent',pkg],{cwd:tmp,encoding:'utf8'}).trim()
      for(const [name,path] of Object.entries(files)){
        const bytes=cache?readFileSync(join(cache,name)):
          execFileSync('tar',['-xOzf',archive,path],{cwd:tmp,maxBuffer:32*1024*1024})
        if(createHash('sha256').update(bytes).digest('hex')!==integrity[name])throw Error('Unexpected asset '+name)
        include(name,bytes)
      }
    }
    for(const name of ['smart.mjs','semantic.mjs','runtime-license.txt'])include(name,readFileSync(name))
  }finally{rmSync(tmp,{recursive:true,force:true})}
}
