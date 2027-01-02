// Pages advanced mode. Only the health route needs Worker execution.
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
export default {
 async fetch(request,env){
   const url=new URL(request.url)
   if(url.pathname!=='/api/health')return env.ASSETS.fetch(request)
   if(!['GET','HEAD'].includes(request.method))
     return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}})
   let ready=false
   try{
     const home=await env.ASSETS.fetch(new Request(new URL('/',url),{method:'HEAD'}))
     ready=home.ok&&home.headers.get('content-type')?.includes('text/html')===true
   }catch{}
   const options={status:ready?200:503,headers:{...headers,'Access-Control-Allow-Origin':'https://taimoor-strawhat.pages.dev'}}
   if(request.method==='HEAD')return new Response(null,options)
   return Response.json({app:'vision',ready,storage:'browser',release:'BUILD_ID'},options)
 }
}
