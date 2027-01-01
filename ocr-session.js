// One short-lived session per request. A failed import can be retried in a fresh worker.
import Tesseract from './tesseract.esm.min.js'
self.onmessage=async({data})=>{
 const root=location.origin+'/ocr'
 let engine
 try{
   engine=await Tesseract.createWorker('eng',1,{
     workerPath:root+'/worker.min.js',workerBlobURL:false,corePath:root+'/tesseract-core-lstm.wasm.js',
     langPath:root,cacheMethod:'none',errorHandler:()=>postMessage({failed:true})
   })
   await engine.setParameters({tessedit_pageseg_mode:'6'})
   const result=await engine.recognize(data)
   postMessage({text:result.data.text.slice(0,5000)})
 }catch{
   postMessage({failed:true})
 }finally{
   if(engine)await engine.terminate()
 }
}
