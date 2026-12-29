import {readFileSync as read,writeFileSync as write,mkdirSync,copyFileSync} from 'node:fs'
const pages=['reports', 'compare']
mkdirSync('public',{recursive:true})
for(const page of ['ui',...pages]){
 const html=read(page+'.html','utf8')
   .replace('<script defer','<script defer src="/browser.js"></script><script defer')
   .replace('</nav>','</nav><aside class="storage">Saved in this browser only · Use non-sensitive data. <button id="eraseLocal" class="minor">Clear local data</button></aside>')
   .replace('Image or GIF · up to 24 frames','PNG or JPEG · up to 5 MiB')
   .replace('image/jpeg,image/gif','image/jpeg')
   .replace('Read English text','OCR and GIF tracking require the Python app')
 write('public/'+(page==='ui'?'index':page)+'.html',html)
}
for (const file of ['app.js','pages.js']){
 const src=read(file,'utf8')
 if(!src.includes('async function api(')||!src.includes('function bind('))throw Error('Review API adapter')
 write('public/'+file,src.slice(0,src.indexOf('async function api('))+src.slice(src.indexOf('function bind(')).replace('Install Tesseract for OCR','On-device analysis'))
}
copyFileSync('browser.js','public/browser.js')
write('public/style.css',read('style.css','utf8')+'\n.storage{font-size:13px;padding:10px 0;display:flex;align-items:center;gap:12px;flex-wrap:wrap}.storage button{font-size:12px;padding:6px 12px}article,p,button{overflow-wrap:anywhere} @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}')
write('public/_headers',`/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'none'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cache-Control: no-cache
`)
