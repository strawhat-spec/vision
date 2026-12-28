import base64
import http.client
import io
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import server


class ApiTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)/"test.db"
        self.http = server.create(0, self.path)
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)
        threading.Thread(target=self.http.serve_forever, kwargs={"poll_interval": .02}, daemon=True).start()

    def request(self, action="state", data=None, status=200, headers=None):
        client = http.client.HTTPConnection("127.0.0.1", self.http.server_port, timeout=25)
        self.addCleanup(client.close)
        route = action if action.startswith("/") else "/api/"+action
        client.request("GET" if data is None else "POST", route, None if data is None else json.dumps(data),
                       {"Content-Type":"application/json", **(headers or {})})
        result = client.getresponse()
        body = result.read()
        self.assertEqual(result.status, status, body[:200])
        return json.loads(body) if "application/json" in result.getheader("Content-Type") else body

    def test_pages(self):
        for path in ['/', '/reports', '/compare']:
            self.assertIn(b'aria-current="page"', self.request(path))
        self.assertIn(b'fetch(', self.request('/pages.js'))
        self.request('/pages.py', status=404)

    def test_routes(self):
        self.assertIn(b"app.js", self.request("/"))
        self.assertIn(b"fetch(", self.request("/app.js"))
        self.assertIn(b"accent", self.request("/style.css"))
        self.request("/local-data/x.db", status=404)
        self.request(headers={"Origin":"https://example.org"}, status=403)
        self.request(headers={"Host":"example.org"}, status=403)
        route = next(iter(server.service.ROUTES))
        self.request(route, [], 400)
        self.request(route, {}, 415, {"Content-Type":"text/plain"})

    def sample(self):
        from PIL import Image,ImageDraw
        from service import encode
        img = Image.new("RGB",(600,240),"white")
        pen = ImageDraw.Draw(img)
        pen.rectangle((40,30,140,130),fill="black")
        pen.ellipse((240,30,340,130),fill="black")
        pen.text((50,166),"VISION 2026",fill="black",font_size=48)
        return {"data":base64.b64encode(encode(img)).decode()}

    def test_shapes(self):
        r = self.request("analyze",self.sample())
        self.assertEqual(set(x["label"] for x in r["regions"][:2]),{"solid box","round"})
        self.assertNotIn("image",self.request("report",{"id":r["id"]}))
        self.request("delete",{"id":r["id"]})
        self.assertEqual(self.request()["history"],[])
        self.request("analyze",{"data":"YWJj"},422)

    def test_text(self):
        if not self.request()["ocr"]:
            self.skipTest("Install tesseract for OCR")
        r = self.request("analyze",dict(self.sample(),ocr=True))
        self.assertIn("2026",r["text"])

    def test_tracking(self):
        from PIL import Image,ImageDraw
        buf = io.BytesIO()
        frames = []
        for offset in (10,20,30):
            img = Image.new("RGB",(120,80),"white")
            ImageDraw.Draw(img).rectangle((offset,5,offset+30,35),fill="black")
            frames.append(img)
        frames[0].save(buf,format="GIF",save_all=True,append_images=frames[1:])
        result = self.request("analyze",{"data":base64.b64encode(buf.getvalue()).decode()})
        self.assertEqual(result["tracks"]["1"], [[0,25,20],[1,35,20],[2,45,20]])
