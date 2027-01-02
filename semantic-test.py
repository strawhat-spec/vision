"""After node browser-build.mjs, run CHROME_BIN=/path/to/chromium python semantic-test.py."""
import http.server
import os
import threading
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == '/minilm.onnx' and self.server.fail_model:
            self.send_error(503)
            return
        self.path = '/public' + self.path
        super().do_GET()

    def end_headers(self):
        for line in Path('public/_headers').read_text().splitlines()[1:]:
            key, value = line.strip().split(': ', 1)
            self.send_header(key, value)
        super().end_headers()


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
server.fail_model = True
threading.Thread(target=server.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:' + str(server.server_port)
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
    context = browser.new_context(viewport={'width': 360, 'height': 800})
    requests = []
    context.on('request', lambda req: requests.append((req.method, req.url)))
    page = context.new_page()
    page.goto(url)
    panel = page.locator('#semanticSearch')
    panel.locator('summary').click()
    field = panel.locator('input')
    start = panel.get_by_role('button', name='Search by meaning')
    feedback = panel.get_by_role('status')
    field.fill('Where can I fix my automobile?')
    field.press('Enter')
    expect(feedback).to_contain_text('No saved')
    assert not any('/smart.mjs' in path for _, path in requests)

    snapshot = page.evaluate("""()=>{
      const texts=['Salad dressing with olive oil and vinegar',
        'The mechanic at the garage repairs cars, brakes and engines.',
        'Piano music and orchestra rehearsals']
      const db={serial:3,reports:texts.map((text,i)=>({id:i+1,text,created:'2026-01-01',regions:[],size:[200,100],threshold:145}))}
      const raw=JSON.stringify(db)
      localStorage.setItem(storageKey,raw)
      return raw
    }""")
    start.click()
    expect(feedback).to_contain_text('Search unavailable', timeout=30000)
    server.fail_model = False
    page.evaluate("""()=>{
      const [start,cancel]=document.querySelectorAll('#semanticSearch button')
      start.click();cancel.click()
    }""")
    expect(feedback).to_have_text('Search cancelled.')
    expect(panel.locator('li')).to_have_count(0)

    field.press('Enter')
    expect(feedback).to_contain_text('Compared 3 passages', timeout=125000)
    assert any('/minilm.onnx' in path for _, path in requests)
    assert all(method=='GET' and path.startswith(url+'/') for method,path in requests)
    expect(panel.locator('li').first).to_contain_text('mechanic')
    expect(panel.locator('li').first.locator('small')).to_contain_text('Suggested OCR category')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    panel.locator('li button').first.click()
    expect(page.locator('#quickSearch')).to_have_value('#2')
    expect(page.locator('#quickCount')).to_contain_text('1 of 3')
    assert page.evaluate('localStorage.getItem(storageKey)') == snapshot
    peer = context.new_page()
    peer.goto(url)
    peer.evaluate('localStorage.removeItem(storageKey)')
    expect(feedback).to_contain_text('History changed')
    expect(panel.locator('li')).to_have_count(0)
    page.wait_for_function("!!navigator.serviceWorker.controller",timeout=45000)
    page.context.set_offline(True)
    page.reload()
    assert page.evaluate("""async()=>{
      const disk=await caches.open('minilm-data-v1')
      const paths=(await disk.keys()).map(r=>new URL(r.url).pathname).sort()
      if(paths.join()!=='/minilm.onnx,/tokenizer.json')return false
      const worker=new Worker('/semantic.mjs',{type:'module'})
      try{
        return await new Promise((resolve,reject)=>{
          setTimeout(()=>reject(Error('offline timeout')),60000)
          worker.onerror=()=>reject(Error('offline worker failed'))
          worker.onmessage=({data})=>{
            if(data.error)reject(Error(data.error))
            if(data.scores)resolve(data.scores[0]>data.scores[1])
          }
          worker.postMessage({query:'bicycle repair',texts:['bicycle repair','fresh fruit']})
        })
      }finally{worker.terminate()}
    }""")
    page.context.set_offline(False)
    print('PASS fresh offline model after reload')
    context.close()
    browser.close()
server.shutdown()
print('PASS semantic search')
