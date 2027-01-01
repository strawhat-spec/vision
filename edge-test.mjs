import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import worker from './public/_worker.js'
const url='https://example.test/api/health'
const assets=async req=>{
 assert.equal(req.url,'https://example.test/')
 assert.equal(req.method,'HEAD')
 assert.equal(req.headers.has('cookie'),false)
 return new Response(null,{headers:{'content-type':'text/html; charset=utf-8'}})
}
const run=(method,fetch=assets)=>worker.fetch(new Request(url,{method,headers:{cookie:'test=1'}}),{ASSETS:{fetch}})
test('public health and build ID',async()=>{
 const result=await run('GET')
 assert.equal(result.status,200)
 assert.equal(result.headers.get('access-control-allow-origin'),'https://taimoor-strawhat.pages.dev')
 assert.equal(result.headers.get('cache-control'),'no-store')
 const data=await result.json()
 assert.equal(data.app,'vision')
 assert.equal(data.ready,true)
 assert.match(data.release,/^[0-9a-f]{12}$/)
 assert.equal((await run('HEAD')).body,null)
 assert.equal((await run('POST')).status,405)
})
test('missing or failed origin fails closed',async()=>{
 for(const fetch of [async()=>new Response(null,{status:404}),async()=>new Response('wrong type'),async()=>{throw Error('test')}]){
   assert.equal((await run('GET',fetch)).status,503)
 }
})
test('static assets stay outside Worker routing',async()=>{
 assert.deepEqual(JSON.parse(readFileSync('public/_routes.json')),{version:1,include:['/api/health'],exclude:[]})
 const req=new Request(new URL('/app.js',url))
 assert.equal(await worker.fetch(req,{ASSETS:{fetch:r=>r}}),req)
})
