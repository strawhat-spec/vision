"""Run python browser-test.py after node browser-build.mjs with Playwright Chromium."""
from playwright.sync_api import sync_playwright,expect
import threading,http.server,os
from pathlib import Path
name='vision'
routes='reports compare'
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path=='/ocr/eng.traineddata.gz' and not getattr(self.server,'failed_once',False):
   self.server.failed_once=True
   self.send_error(503)
   return
  if self.path[1:] in routes.split():self.path+='.html'
  self.path='/public'+self.path
  super().do_GET()
 def end_headers(self):
  for line in Path('public/_headers').read_text().splitlines()[1:]:
   key,val=line.strip().split(': ',1)
   self.send_header(key,val)
  super().end_headers()
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
url='http://127.0.0.1:'+str(server.server_port)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
 p=b.new_page()
 p.set_default_timeout(4500)
 # Two 10x10 squares in successive frames move 20 pixels horizontally.
 import base64
 media_context=b.new_context()
 media=media_context.new_page()
 requests=[]
 media.on('request',lambda r:requests.append((r.method,r.url)))
 media.goto(url)
 gif=base64.b64decode('R0lGODlhUAAoAIEAAP///wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAUAAoAAAIeAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkx4DqFzJEmVKljBddoQZU+ZGmi1tasS5UudOngF8ZgQaVOhFokaPAk1qESnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs1kDAgAh+QQBCgACACwKAAoAHgAKAIH///8AAAAAAAAAAAAIQwABCBxIUIDBgwgDKFzIkKBDAAgjCmBIMcDDghIPVmx4UWBGjRsVdvT4cWJIiyNLmgw5EmLJkyg7qoTZcubJmi9PBgQAOw==')
 media.set_input_files('#photo',{'name':'move.gif','mimeType':'image/gif','buffer':gif})
 media.click('#run')
 media.locator('#results').filter(has_text='Motion tracks').wait_for(timeout=7000)
 assert media.evaluate('report.tracks')=={'1':[[0,15,15],[1,35,15]]}
 assert not any('/ocr/' in u for _,u in requests)
 assert media.evaluate('''async()=>{
   const bytes=Uint8Array.from(atob('R0lGODlhUAAoAIEAAP///wAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAUAAoAAAIeAABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkx4DqFzJEmVKljBddoQZU+ZGmi1tasS5UudOngF8ZgQaVOhFokaPAk1qESnTp1CjSp1KtarVq1izat3KtavXr2DDih1LtqzZs1kDAgAh+QQBCgACACwKAAoAHgAKAIH///8AAAAAAAAAAAAIQwABCBxIUIDBgwgDKFzIkKBDAAgjCmBIMcDDghIPVmx4UWBGjRsVdvT4cWJIiyNLmgw5EmLJkyg7qoTZcubJmi9PBgQAOw=='),c=>c.charCodeAt(0))
   bytes.set([255,255,255,255],6)
   try{await api('analyze',{file:new Blob([bytes]),threshold:145})}
   catch(e){return e.message.includes('megapixels')}
 }''')
 media.evaluate('''()=>{
   const c=document.createElement('canvas')
   c.width=600;c.height=120
   const g=c.getContext('2d')
   g.fillStyle='white';g.fillRect(0,0,600,120)
   g.fillStyle='black';g.font='bold 64px sans-serif';g.fillText('VISION TEST',24,85)
   return new Promise(done=>c.toBlob(blob=>{
     const files=new DataTransfer()
     files.items.add(new File([blob],'letters.png',{type:'image/png'}))
     const input=document.querySelector('#photo')
     input.files=files.files;input.dispatchEvent(new Event('change'));done()
   }))
 }''')
 # While OCR is waiting for the English model, another tab can still read committed reports.
 peer=media.context.new_page()
 peer.goto(url)
 media.evaluate("""()=>{
   const recognize=window.realOCR=recognizeEnglish
   recognizeEnglish=async canvas=>{
     await new Promise(resume=>{window.resumeOCR=resume;document.body.dataset.ocr="loading"})
     return recognize(canvas)
   }
 }""")
 media.check('#ocr')
 media.click('#run')
 media.wait_for_selector("body[data-ocr=loading]",timeout=5000)
 snapshot=peer.evaluate("""()=>Promise.race([
   Promise.all([api('state'),api('manage'),api('report',{id:1}),api('metrics',{ids:[1]})])
     .then(([state,manage,report,metrics])=>[state.history.length,manage.history.length,report.id,metrics.length]),
   new Promise(resolve=>setTimeout(()=>resolve('blocked'),1500))
 ])""")
 media.evaluate('resumeOCR()')
 assert snapshot==[1,1,1,1],snapshot
 # First English model download fails. Keep the input and retry in this tab.
 media.wait_for_selector('#run:enabled',timeout=8000)
 assert server.failed_once and 'OCR' in media.inner_text('#status')
 assert peer.evaluate("api('state').then(s=>s.history.length)")==1
 assert media.evaluate("document.querySelector('#photo').files[0].name")=='letters.png'
 media.evaluate("delete document.body.dataset.ocr")
 media.click('#run')
 media.wait_for_selector("body[data-ocr=loading]",timeout=5000)
 media.evaluate('resumeOCR()')
 media.wait_for_selector('#run:enabled',timeout=35000)
 assert peer.evaluate("api('state').then(s=>s.history.length)") == 2
 peer.close()
 assert 'VISION TEST' in media.inner_text('#results'),media.inner_text('#status')+media.inner_text('#results')[:120]
 assert any('/ocr/' in u for _,u in requests)
 assert all(m=='GET' and u.startswith((url+'/','blob:', 'data:')) for m,u in requests),[(m,u[:60]) for m,u in requests]
 # Repeat recognition on scaled 8 MP inputs and ensure sessions terminate.
 media.evaluate("""()=>{
   recognizeEnglish=window.realOCR
   const Native=Worker
   window.sessions=0
   window.Worker=class extends Native{
     constructor(...args){super(...args);sessions++}
     terminate(){sessions--;super.terminate()}
   }
 }""")
 outcome=media.evaluate("""async()=>{
   const c=document.createElement('canvas')
   c.width=4000;c.height=2000
   const g=c.getContext('2d')
   g.fillStyle='white';g.fillRect(0,0,c.width,c.height)
   g.fillStyle='black';g.font='bold 200px sans-serif';g.fillText('VISION TEST',100,400)
   const results=[]
   for(const type of ['image/png','image/jpeg']){
     const file=await new Promise(done=>c.toBlob(done,type))
     const r=await api('analyze',{file,threshold:145,ocr:true,preview:false})
     results.push([r.size,r.text.trim(),sessions])
   }
   c.width=4100;c.height=3000
   const original=createImageBitmap
   window.createImageBitmap=()=>{throw Error('decoded oversized image')}
   for(const type of ['image/png','image/jpeg']){
     const file=await new Promise(done=>c.toBlob(done,type))
     try{await api('analyze',{file,threshold:145,ocr:true})}
     catch(e){results.push(e.message)}
   }
   window.createImageBitmap=original
   c.width=c.height=0
   return results
 }""")
 assert outcome[:2]==[[[1400,700],'VISION TEST',0]]*2,outcome
 assert len(outcome)==4 and all('12 megapixels' in x for x in outcome[2:]),outcome
 media_context.close()
 # Orientation 6 rotates the 2000 x 1000 source clockwise. Reuse its decoded preview.
 rotated=b.new_page()
 rotated.goto(url)
 rotated.evaluate('''async()=>{
   const c=document.createElement('canvas')
   c.width=2000;c.height=1000
   const g=c.getContext('2d')
   g.fillStyle='white';g.fillRect(0,0,2000,1000)
   g.fillStyle='black';g.fillRect(100,100,200,300)
   const jpeg=await new Promise(done=>c.toBlob(done,'image/jpeg'))
   const exif=new Uint8Array([255,225,0,34,69,120,105,102,0,0,77,77,0,42,0,0,0,8,0,1,1,18,0,3,0,0,0,1,0,6,0,0,0,0,0,0])
   window.jpeg=jpeg
   window.exif=exif
   window.fullReads=0
   const read=File.prototype.arrayBuffer
   File.prototype.arrayBuffer=function(){fullReads++;return read.call(this)}
   const transfer=new DataTransfer()
   transfer.items.add(new File([jpeg.slice(0,2),exif,jpeg.slice(2)],'turned.jpg',{type:'image/jpeg'}))
   const input=document.querySelector('#photo')
   input.files=transfer.files
   input.dispatchEvent(new Event('change'))
 }''')
 rotated.wait_for_selector('#picture:visible')
 assert rotated.evaluate("document.querySelector('#picture').naturalWidth")==1000
 rotated.evaluate('''()=>{
   const decode=createImageBitmap,create=document.createElement.bind(document)
   window.copies=0;window.workspaces=[]
   window.createImageBitmap=(...args)=>{copies++;return decode(...args)}
   document.createElement=(...args)=>{
     const item=create(...args)
     if(item instanceof HTMLCanvasElement)workspaces.push(item)
     return item
   }
 }''')
 for _ in range(3):
  rotated.click('#suggestThreshold')
  rotated.wait_for_selector('#suggestThreshold:enabled')
 rotated.click('#run')
 rotated.wait_for_selector('#run:enabled')
 assert rotated.evaluate('report.size')==[700,1400]
 assert rotated.evaluate('report.regions[0].box[0]')>400
 stats=rotated.evaluate('[copies,workspaces.map(c=>c.width*c.height)]')
 assert stats==[0,[0,0,0,0]],stats
 assert rotated.evaluate('fullReads')==0,rotated.evaluate('fullReads')
 # Mirrored and rotated EXIF variants must preserve the corner of the dark box.
 for orientation,corner in [(1,'TL'),(2,'TR'),(3,'BR'),(4,'BL'),(5,'TL'),(6,'TR'),(7,'BR'),(8,'BL')]:
  rotated.evaluate('''orientation=>{
    exif[29]=orientation
    const files=new DataTransfer()
    files.items.add(new File([jpeg.slice(0,2),exif,jpeg.slice(2)],'orientation.jpg',{type:'image/jpeg'}))
    const input=document.querySelector('#photo')
    input.files=files.files
    input.dispatchEvent(new Event('change'))
  }''',orientation)
  rotated.wait_for_selector('#picture:visible')
  rotated.click('#run')
  rotated.wait_for_selector('#run:enabled')
  width,height=rotated.evaluate('report.size')
  assert [width,height]==([1400,700] if orientation<=4 else [700,1400])
  x,y=rotated.evaluate('report.regions[0].box.slice(0,2)')
  assert ('T' if y<height/2 else 'B')+('L' if x<width/2 else 'R')==corner,orientation
 assert rotated.evaluate('copies===0&&workspaces.every(c=>c.width===0&&c.height===0)')
 rotated.close()
 errors=[]
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.goto(url)
 click=p.click
 p.click('#suggestThreshold')
 p.locator('#status').filter(has_text='Suggested').wait_for()
 assert 1<=int(p.input_value('#threshold'))<=254
 assert p.evaluate('suggestThreshold([22,22,22,255,22,22,22,255])===null')
 assert p.evaluate('suggestThreshold([10,10,10,255,200,200,200,255])') in range(104,107)
 assert p.locator('#history article').count()==0
 p.locator('#threshold').fill('145')
 def see(selector,text):
  p.locator(selector).filter(has_text=text).first.wait_for()
 click('#run')
 see('#results','Rectangular')
 click('#magnify button:text("Zoom in")')
 see('#magnify','200%')
 assert p.eval_on_selector('#imageViewport','e=>e.scrollWidth>e.clientWidth')
 click('#toggle')
 assert p.is_hidden('#magnify')
 click('button:text-is("Inspect region 1")')
 p.wait_for_selector('#imageViewport:focus')
 click('#magnify button:text("Fit image")')
 see('#magnify','100%')
 assert p.is_disabled('#magnify button:text("Zoom out")')
 see('#results','Area 24920 px² · Box coverage 100.0%')
 see('#results','Oval-like')
 p.set_viewport_size({'width':360,'height':800})
 click('#magnify button:text("Zoom in")')
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
 click('#magnify button:text("Fit image")')
 p.set_viewport_size({'width':1280,'height':720})
 p.locator('#threshold').press('ArrowRight')
 click('#run')
 see('#history','Report 2')
 p.fill('#quickSearch','720x360')
 p.select_option('#quickScope','high')
 assert p.locator('#history article:visible h3').all_inner_texts()==['Report 2']
 p.fill('#quickSearch','#1')
 see('#quickCount','No matching reports')
 p.select_option('#quickScope','normal')
 assert p.locator('#history article:visible h3').all_inner_texts()==['Report 1']
 click('#quickReset')
 assert p.locator('#history article:visible').count()==2
 p.goto(url+'/compare')
 see('#delta','threshold')
 click('#overlap summary')
 assert p.locator('#overlap li').count()>0
 p.locator('#overlap input').fill('90')
 see('#overlap','90% minimum')
 with p.expect_download() as matched: click('#overlap button')
 import json
 paired=json.loads(matched.value.path().read_text())
 assert paired['minimumOverlap']==.9 and paired['matches']
 assert len({x['comparison'] for x in paired['matches']})==len(paired['matches'])
 assert p.evaluate("""()=>{
 const a={size:[10,10],regions:[{box:[1,1,3,3],area:9},{box:[1,1,3,3],area:9}]}
 const b={size:[20,20],regions:[{box:[2,2,6,6],area:36}]}
 const result=pairOutlines(a,b,0,1)
 return result.matches.length===1&&result.baselineOnly.length===1&&pairOutlines(a,b,10,.5).matches.length===0
 }""")
 p.select_option('#right','2')
 assert p.is_hidden('#delta')
 p.select_option('#right','1')
 p.wait_for_selector('#delta button')
 p.evaluate("async()=>{if(document.activeViewTransition)await document.activeViewTransition.finished}")
 with p.expect_download() as comparison: click('#delta button:text("Export comparison CSV")')
 lines=comparison.value.path().read_text().splitlines()
 assert len(lines)==3 and lines[0]=='report,width,height,threshold,regions'
 assert lines[1].startswith('2,720,360,') and lines[2].startswith('1,720,360,')
 see('#delta','threshold')
 click('#swap')
 assert p.input_value('#left')=='1' and p.input_value('#right')=='2'
 with p.expect_download() as reverse: click('#delta button:text("Export comparison CSV")')
 assert reverse.value.path().read_text().splitlines()==[lines[0],lines[2],lines[1]]
 p.goto(url+'/reports')
 click('button:text("View measurements") >> nth=0')
 see('#list','720')
 click('button:text("Set reference region")')
 see('.region-map','Choose another region')
 click('button:text("Find nearest region")')
 assert p.get_by_label('Inspect region').evaluate('el=>el.selectedIndex')>0
 see('.region-map','px apart')
 p.get_by_label('Inspect region').select_option(index=1)
 see('.region-map','px apart · Area change')
 see('.region-map [role=status]','Region 2')
 with p.expect_download() as annotated:click('button:text("Save marked map")')
 assert annotated.value.suggested_filename.endswith('-region-2.png')
 png=annotated.value.path().read_bytes()
 assert png[:8]==bytes.fromhex('89504e470d0a1a0a') and int.from_bytes(png[16:20],'big')==640
 assert int.from_bytes(png[20:24],'big')==420
 click('button:text("Clear reference region")')
 assert 'px apart' not in p.inner_text('.region-map')
 assert p.locator('.region-map canvas').count()==1
 click('button:text("View measurements") >> nth=0')
 see('.region-map [role=status]','Region 1')
 click('a:text("Use as baseline") >> nth=1')
 p.wait_for_selector('#delta button')
 p.evaluate("async()=>{if(document.activeViewTransition)await document.activeViewTransition.finished}")
 assert p.input_value('#left')=='1' and p.input_value('#right')=='2'
 p.goto(url)
 metrics=p.evaluate('''async()=>{const c=document.createElement('canvas');c.width=c.height=512
 const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,512,512);g.fillStyle='black'
 for(let i=0;i<400;i++)g.fillRect((i%20)*20,Math.floor(i/20)*20,8,8)
 const r=await api('analyze',{data:c.toDataURL().split(',')[1],threshold:100})
 return [r.total,r.regions.length,(await api('metrics',{ids:[r.id]}))[0].regions.length]}''')
 assert metrics==[400,100,400],metrics
 ranked=p.evaluate("""async()=>{
   const canvas=document.createElement('canvas')
   canvas.width=canvas.height=512
   const g=canvas.getContext('2d')
   g.fillStyle='white';g.fillRect(0,0,512,512);g.fillStyle='black'
   for(let i=0;i<1600;i++)g.fillRect(i%40*12,Math.floor(i/40)*12,5,5)
   g.fillRect(0,490,20,20)
   const report=await processRequest({serial:0,reports:[]},'analyze',{data:canvas.toDataURL().split(',')[1],threshold:100})
   return [report.total,report.regions.length,report.regions[0].area,report.regions[99].box]
 }""")
 assert ranked==[1601,100,400,[216,24,5,5]],ranked
 p.goto(url+'/compare')
 see('#delta','Baseline 1525.88')
 assert p.locator('#list progress').first.get_attribute('value')=='400'
 click('#swap')
 see('#delta','Comparison 1525.88')
 see('#delta','Density change · +')
 import json
 with p.expect_download() as pair: click('button:text("Save comparison JSON")')
 summary=json.loads(pair.value.path().read_text())
 see('#delta','Comparison 64 px²')
 assert p.locator('#list canvas').count()==2
 see('#list','100 shown · 100 retained · 400 detected')
 p.select_option('#outlineControls select','100')
 see('#list','0 shown · 100 retained · 400 detected')
 assert p.locator('#list canvas').first.evaluate("e=>e.getContext('2d').getImageData(0,0,1,1).data[3]")==255
 p.select_option('#outlineControls select','0')
 see('#list','100 shown · 100 retained · 400 detected')
 see('#delta','Comparison 0.0244%')
 assert summary['largestRegionPercent']['comparison']==0.0244
 shares=summary['largestRegionPercent']
 diff=summary['change']['sharePercentagePoints']
 assert diff==round(shares['comparison']-shares['baseline'],4)
 see('#delta','percentage points')
 click('#swap')
 with p.expect_download() as flipped:click('button:text("Save comparison JSON")')
 assert json.loads(flipped.value.path().read_text())['change']['sharePercentagePoints']==-diff
 click('#swap')
 assert summary['largestRetainedPixels']['comparison']==64
 assert summary['baseline']['report']==2 and summary['comparison']['regionsPerMegapixel']==1525.88
 base=summary['baseline']
 density=base['regions']*1e6/(base['width']*base['height'])
 assert summary['change']['densityPercent']==(round(100*(400e6/512**2-density)/density,2) if density else None)
 see('#delta','Relative density change')
 assert summary['change']['regions']==400-summary['baseline']['regions']
 assert set(summary['comparison'])=={'report','width','height','threshold','regions','regionsPerMegapixel'}
 assert p.url.endswith('#pair-2-3')
 p.reload()
 see('#delta','Comparison 1525.88')
 assert p.input_value('#left')=='2' and p.input_value('#right')=='3'
 p.goto(url+'/reports')
 with p.expect_download() as saved: click('button:text("Export measurements CSV")')
 archive=saved.value.path().read_text().splitlines()
 assert len(archive)==4 and archive[1]=='3,512,512,100,400,1525.88'
 click('#selectionSummary summary')
 see('#selectionSummary','All · 3 reports')
 see('#selectionSummary','Mixed thresholds')
 p.check('input[value="1"]')
 p.check('input[value="3"]')
 with p.expect_download() as subset: click('button:text("Export selected CSV (2)")')
 assert subset.value.path().read_text().splitlines()==[archive[0],archive[1],archive[3]]
 see('#selectionSummary','Selected · 2 reports')
 with p.expect_download() as report_stats: click('#selectionSummary button')
 stats=json.loads(report_stats.value.path().read_text())
 rows=[list(map(int,line.split(',')[:5])) for line in [archive[1],archive[3]]]
 pixels=sum(row[1]*row[2] for row in rows)
 regions=sum(row[4] for row in rows)
 assert stats==dict(reportIds=[3,1],pixels=pixels,regions=regions,regionsPerMegapixel=round(regions*1e6/pixels,2),thresholds=sorted(set(row[3] for row in rows))),stats
 click('button:text("Invert selection")')
 see('#selectionSummary','Selected · 1 report')
 assert 'Mixed thresholds' not in p.inner_text('#selectionSummary')
 with p.expect_download() as inverse: click('button:text("Export selected CSV (1)")')
 assert inverse.value.path().read_text().splitlines()==[archive[0],archive[2]]
 click('button:text("Clear selection")')
 assert p.locator('#list input:checked').count()==0
 see('#selectionSummary','All · 3 reports')
 p.set_viewport_size({'width':360,'height':820})
 assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
 assert p.is_visible('button:text("Export measurements CSV")')
 for width in [360,1280]:
  p.set_viewport_size({'width':width,'height':820})
  for path in ['']+routes.split():
   p.goto(url+'/'+path)
   expect(p.locator('#count')).not_to_have_text('')
   assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'),(path,width)
 assert not errors,errors
 # Opt-in image and threshold recovery; analysis clears the matching draft.
 import base64
 r=b.new_page()
 r.goto(url)
 r.locator('#threshold').press('ArrowRight')
 threshold=r.input_value('#threshold')
 encoded=r.evaluate("""()=>{const c=document.createElement('canvas');c.width=20;c.height=20;c.getContext('2d').fillRect(0,0,20,20);return c.toDataURL().split(',')[1]}""")
 source={"name":"draft.png","mimeType":"image/png","buffer":base64.b64decode(encoded)}
 # A high-resolution batch must not allocate temporary base64 files or unused PNG previews.
 large=b.new_page()
 large.goto(url)
 large.click('#batch summary')
 large.evaluate("""async()=>{
   const canvas=document.createElement('canvas')
   canvas.width=4096;canvas.height=2048
   const g=canvas.getContext('2d')
   g.fillStyle='white';g.fillRect(0,0,4096,2048)
   g.fillStyle='black';g.fillRect(128,128,2048,1024)
   const files=new DataTransfer()
   for(const format of ['png','jpeg']){
     const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/'+format))
     files.items.add(new File([blob],'large.'+format,{type:blob.type}))
   }
   document.querySelector('#batch input').files=files.files
   window.surfaces=[]
   const create=document.createElement.bind(document)
   document.createElement=(...args)=>{
     const element=create(...args)
     if(element instanceof HTMLCanvasElement)surfaces.push(element)
     return element
   }
   window.encodings=0
   for(const [proto,key] of [[FileReader.prototype,'readAsDataURL'],[HTMLCanvasElement.prototype,'toDataURL']]){
     const original=proto[key]
     proto[key]=function(...args){window.encodings++;return original.apply(this,args)}
   }
 }""")
 large.click('#batch button:text("Analyze batch")')
 large.locator('#batch').filter(has_text='2 saved · 0 failed').wait_for(timeout=12000)
 assert large.evaluate("JSON.parse(localStorage.getItem(storageKey)).reports.every(r=>r.total===1&&r.size.join(',')==='1400,700')")
 assert large.evaluate("window.encodings") == 0,large.evaluate("window.encodings")
 sizes=large.evaluate("surfaces.map(c=>c.width*c.height)")
 assert sizes==[0,0],sizes
 large.close()

 # Replacing a selected image must not show the old preview, even after a failed read.
 failed=b.new_page()
 failed.set_default_timeout(6000)
 failed.goto(url)
 failed.evaluate("""()=>{window.encoded=0;window.revoked=[]
   const original=FileReader.prototype.readAsDataURL, release=URL.revokeObjectURL
   FileReader.prototype.readAsDataURL=function(...args){window.encoded++;return original.apply(this,args)}
   URL.revokeObjectURL=url=>{window.revoked.push(url);release.call(URL,url)}
 }""")
 failed.set_input_files('#photo',source)
 expect(failed.locator('#picture')).to_have_js_property('naturalWidth',20)
 firstURL=failed.get_attribute('#picture','src')
 failed.set_input_files('#photo',{**source,'buffer':bytes(5242881)})
 failed.locator('#status').filter(has_text='5 MiB').wait_for()
 assert not failed.get_attribute('#picture','src'), 'Stale source retained after oversized selection'
 assert failed.is_hidden('#picture') and firstURL in failed.evaluate('window.revoked')
 failed.set_input_files('#photo',{**source,'buffer':b'not an image'})
 failed.locator('#status').filter(has_text='Could not preview').wait_for()
 assert failed.is_hidden('#picture')
 failed.set_input_files('#photo',source)
 expect(failed.locator('#picture')).to_have_js_property('naturalWidth',20)
 failed.click('#run')
 failed.wait_for_selector('#imageViewport')
 assert failed.evaluate('window.encoded')==0
 failed.click('#toggle')
 assert failed.is_visible('#picture')
 failed.set_input_files('#photo',[])
 assert failed.is_visible('#sample') and not failed.get_attribute('#picture','src')
 failed.close()
 batch=b.new_page()
 batch.set_default_timeout(6000)
 batch.goto(url)
 batch.click('#batch summary')
 # Stop a batch queued behind another operation without saving or decoding the waiting file.
 batch.evaluate('''()=>new Promise(ready=>{
   navigator.locks.request(storageKey,()=>new Promise(release=>{window.unlock=release;ready()}))
 })''')
 batch.set_input_files('#batch input',[source,{**source,'name':'other.png'}])
 batch.click('#batch button:text("Analyze batch")')
 for _ in range(100):
  if batch.evaluate("async()=> (await navigator.locks.query()).pending.some(lock=>lock.name===storageKey)"):break
  batch.wait_for_timeout(25)
 else:raise AssertionError('Batch did not queue for the workspace lock')
 batch.click('#batch button:text("Stop after current image")')
 batch.evaluate("unlock()")
 batch.wait_for_selector('#batch button:text("Analyze batch"):enabled')
 assert batch.inner_text('#batch [role=status]')=='0 saved · 0 failed · 2 skipped',batch.inner_text('#batch [role=status]')
 assert batch.evaluate("localStorage.getItem(storageKey)===null")
 with batch.expect_download() as stopped: batch.click('#batch button:text("Save batch JSON")')
 payload=json.loads(stopped.value.path().read_text())
 assert payload['selected']==2 and payload['rows']==[]
 batch.set_input_files('#batch input',[source,{**source,'buffer':b'bad','name':'bad.png'},{**source,'name':'second.png'}])
 batch.click('#batch button:text("Analyze batch")')
 batch.locator('#batch').filter(has_text='2 saved · 1 failed · 0 skipped').wait_for()
 with batch.expect_download() as record: batch.click('#batch button:text("Save batch JSON")')
 payload=json.loads(record.value.path().read_text())
 assert payload['rows'][2]['report']==2 and 'error' in payload['rows'][1]
 assert 'image' not in payload['rows'][0] and payload['threshold']==145
 # Mid-batch quota failure should keep only unfinished files selected for retry.
 batch.evaluate("""()=>{
   const write=Storage.prototype.setItem
   let count=0
   Storage.prototype.setItem=function(key,value){
     if(key===storageKey&&++count===2){
       Storage.prototype.setItem=write
       throw new DOMException('full','QuotaExceededError')
     }
     return write.call(this,key,value)
   }
 }""")
 batch.set_input_files('#batch input',[{**source,'name':name+'.png'} for name in ['one','two','three']])
 batch.click('#batch button:text("Analyze batch")')
 batch.wait_for_selector('#batch button:text("Analyze batch"):enabled')
 assert '1 saved · 1 failed · 1 skipped' in batch.inner_text('#batch [role=status]'),batch.inner_text('#batch [role=status]')
 assert batch.evaluate("Array.from(document.querySelector('#batch input').files,f=>f.name)")==['two.png','three.png']
 assert batch.evaluate("JSON.parse(localStorage.getItem(storageKey)).serial")==3
 batch.click('#batch button:text("Analyze batch")')
 batch.locator('#batch [role=status]').filter(has_text='2 saved · 0 failed · 0 skipped').wait_for()
 batch.reload()
 batch.locator('#history').filter(has_text='Report 2').wait_for()
 assert batch.locator('#history article').count()==5
 # Selective removal is confirmed and rejects stale history as a unit.
 assert batch.get_by_text('Select report 5',exact=True).is_visible()
 batch.get_by_label('Select report 5',exact=True).check()
 batch.get_by_label('Select report 3',exact=True).check()
 batch.once('dialog',lambda d:d.dismiss())
 batch.click('#deleteSelected')
 assert batch.locator('#history article').count()==5
 batch.evaluate("window.original=localStorage.getItem(storageKey); localStorage.setItem(storageKey,original+' ')")
 batch.once('dialog',lambda d:d.accept())
 batch.click('#deleteSelected')
 batch.locator('#status').filter(has_text='History changed').wait_for()
 assert batch.evaluate("localStorage.getItem(storageKey)===original+' '")
 batch.reload()
 batch.get_by_label('Select report 5',exact=True).check()
 batch.get_by_label('Select report 3',exact=True).check()
 batch.once('dialog',lambda d:d.accept())
 batch.click('#deleteSelected')
 expect(batch.locator('#history article')).to_have_count(3)
 assert batch.evaluate("JSON.parse(localStorage.getItem(storageKey)).reports.map(r=>r.id)")==[4,2,1]
 assert batch.evaluate("JSON.parse(localStorage.getItem(storageKey)).serial")==5
 batch.close()
 r.check('#keepImageDraft')
 r.set_input_files('#photo',source)
 r.locator('#draftStatus').filter(has_text='Image draft saved').wait_for()
 r.reload()
 r.locator('#draftStatus').filter(has_text='image draft restored').wait_for()
 assert r.input_value('#threshold')==threshold
 assert r.locator('#photo').evaluate("(e)=>e.files[0].name")=='draft.png'
 r.click('#run')
 r.locator('#history').filter(has_text='Report 1').wait_for()
 r.reload()
 assert r.input_value('#threshold')=='145'
 assert r.locator('#photo').evaluate("(e)=>e.files.length")==0
 r.set_input_files('#photo',source)
 r.reload()
 assert r.locator('#photo').evaluate("(e)=>e.files.length")==0
 r.check('#keepImageDraft')
 r.set_input_files('#photo',source)
 r.locator('#draftStatus').filter(has_text='Image draft saved').wait_for()
 r.click('#discardDraft')
 r.locator('#draftStatus').filter(has_text='draft discarded').wait_for()
 r.reload()
 assert r.locator('#photo').evaluate("(e)=>e.files.length")==0
 r.close()
 # A stale tab must neither overwrite nor discard another editor's saved value.
 shared=b.new_context()
 first=shared.new_page()
 first.goto(url)
 other=first.context.new_page()
 other.goto(url)
 first.locator('#threshold').press('ArrowRight')
 other.locator('#threshold').press('ArrowLeft')
 other.locator('#draftStatus').filter(has_text='another tab').wait_for(timeout=4000)
 pending=other.input_value('#threshold')
 other.click('#discardDraft')
 assert other.input_value('#threshold')==pending
 other.reload()
 assert other.input_value('#threshold')==first.input_value('#threshold')
 other.click('#discardDraft')
 assert other.evaluate("draftRead('threshold')===null")
 # Protect an opt-in image from stale replacement and deletion.
 first.reload()
 first.check('#keepImageDraft')
 first.set_input_files('#photo',source)
 first.locator('#draftStatus').filter(has_text='Image draft saved').wait_for(timeout=5000)
 other.check('#keepImageDraft')
 other.set_input_files('#photo',{**source,'name':'stale.png'})
 other.locator('#draftStatus').filter(has_text='Image draft changed').wait_for(timeout=5000)
 other.click('#discardDraft')
 other.locator('#draftStatus').filter(has_text='Image draft changed').wait_for(timeout=5000)
 other.reload()
 other.locator('#draftStatus').filter(has_text='image draft restored').wait_for(timeout=5000)
 assert other.locator('#photo').evaluate('e=>e.files[0].name')=='draft.png'
 other.close()
 shared.close()
 q=b.new_page()
 q.goto(url)
 assert q.evaluate("!localStorage.getItem(storageKey)||localStorage.getItem(storageKey)!=="+repr(p.evaluate("localStorage.getItem(storageKey)")))
 p.on('dialog',lambda d:d.accept())
 with p.expect_navigation():click('#eraseLocal')
 b.close()
 print('PASS',name)

