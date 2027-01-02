import {readFileSync as read,writeFileSync as write,mkdirSync,copyFileSync} from 'node:fs'
const pages=['reports', 'compare']
mkdirSync('public',{recursive:true})
for(const page of ['ui',...pages]){
 const html=read(page+'.html','utf8')
   .replace('<script defer','<script defer src="/browser.js"></script><script defer')
   .replace('</nav>','</nav><aside class="storage">Saved in this browser only · Use non-sensitive data. <button id="eraseLocal" class="minor">Clear local data</button></aside>')
   .replace('<button id="run">','<label><input type="checkbox" id="keepImageDraft"> Keep selected image locally as an unfinished draft</label><p id="draftStatus" role="status" class="draft-status">Unsubmitted edits can be recovered on this browser.</p><button type="button" id="discardDraft" class="minor">Discard draft</button><button id="run">')
   .replace('Image or GIF · up to 24 frames','PNG, JPEG or GIF · 5 MiB · GIFs up to 24 frames, 0.9 MP each')
   .replace('Read English text','Read English text on this device (downloads OCR tools on first use)')
 write('public/'+(page==='ui'?'index':page)+'.html',html)
}
for (const file of ['app.js','pages.js']){
 const src=read(file,'utf8')
 if(!src.includes('async function api(')||!src.includes('function bind('))throw Error('Review API adapter')
 write('public/'+file,src.slice(0,src.indexOf('async function api('))+src.slice(src.indexOf('function bind(')).replace('Install Tesseract for OCR','On-device analysis'))
}
copyFileSync('browser.js','public/browser.js')
write('public/style.css',read('style.css','utf8')+'\n.storage{font-size:13px;padding:10px 0;display:flex;align-items:center;gap:12px;flex-wrap:wrap}.storage button{font-size:12px;padding:6px 12px}article,p,button{overflow-wrap:anywhere}.draft-status{font-size:12px;margin:8px 0;overflow-wrap:anywhere}#discardDraft{margin:0 0 8px} @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}')
write('public/_headers',`/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cache-Control: no-cache
`)

// Limit function invocations to health checks. Static requests keep Pages headers.
const {createHash}=await import('node:crypto')
const digest=createHash('sha256')
for(const name of ['index.html','app.js','pages.js','browser.js','style.css','_headers',...pages.map(p=>p+'.html')]){
 digest.update(name).update(read('public/'+name))
}
mkdirSync('public/ocr',{recursive:true})
copyFileSync('ocr-session.js','public/ocr/session.js')
digest.update('session.js').update(read('ocr-session.js'))
for(const path of [
 ...['tesseract.esm.min.js','worker.min.js','worker.min.js.LICENSE.txt','tesseract.min.js.LICENSE.txt'].map(f=>'tesseract.js/dist/'+f),
 'tesseract.js-core/tesseract-core-lstm.wasm.js','@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
 'tesseract.js/LICENSE.md','tesseract.js-core/LICENSE'
]){
 const file=path.split('/').at(-1)
 const asset=read('node_modules/'+path)
 write('public/ocr/'+file,asset)
 digest.update(file).update(asset)
}
import {addSearch} from './smart-build.mjs'
addSearch(digest)
const worker=read('worker.mjs','utf8')
const release=digest.update(worker).digest('hex').slice(0,12)
write('public/_worker.js',worker.replace('BUILD_ID',release))
write('public/_routes.json',JSON.stringify({version:1,include:['/api/health'],exclude:[]}))
