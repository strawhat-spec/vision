import base64
import io
import math
import json
import shutil
import subprocess
from time import perf_counter

import numpy as np
from PIL import Image, ImageDraw, ImageOps
from scipy import ndimage

PORT = 8103
ROUTES = {"/api/analyze": "analyze", "/api/report": "report", "/api/delete": "delete"}
# helpers
class Invalid(ValueError):
    """A message safe to display in the local UI."""


def field(p, key, limit):
    value = p.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise Invalid(f"Enter {key} (1–{limit} characters).")
    return value.strip()


def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql, args)]



def encode(img):
    out = io.BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def identify(img, threshold):
    grey = np.asarray(img.convert("L"))
    mask = grey < threshold
    if np.mean(mask) > .5:
        mask = ~mask
    labels, count = ndimage.label(mask)
    if count > 20000:
        raise Invalid("Too many regions. Change threshold or simplify the image.")
    regions = []
    for k, bounds in enumerate(ndimage.find_objects(labels), 1):
        y, x = bounds
        w, h = x.stop-x.start, y.stop-y.start
        if w*h < 300 or min(w, h) < 8:
            continue
        coverage = float(np.mean(labels[bounds] == k))
        kind = "solid box" if coverage > .94 else "round" if .72 < coverage < .84 and .84 < w/h < 1.19 else "region"
        regions.append({"label": kind, "box": [x.start, y.start, x.stop-1, y.stop-1],
                        "coverage": round(coverage, 3)})
    return sorted(regions, key=lambda r: (r["box"][2]-r["box"][0])*(r["box"][3]-r["box"][1]), reverse=True)[:60]


def track(source, threshold):
    """Match regions center-to-center across a bounded animated GIF."""
    if source.width * source.height > 900000:
        raise Invalid("Use a GIF below 0.9 megapixels per frame.")
    previous = {}
    tracks = {}
    for index in range(25):
        try:
            source.seek(index)
        except EOFError:
            break
        if index == 24:
            raise Invalid("Use at most 24 frames.")
        frame = source.convert("RGB")
        items = identify(frame, threshold)
        current = {}
        for item in items:
            x, y, right, bottom = item["box"]
            center = ((x + right) // 2, (y + bottom) // 2)
            distance, key = min(((math.dist(pt, center), key) for key, pt in previous.items()),
                                default=(float("inf"), None))
            if distance > 65:
                key = len(tracks) + 1
                tracks[key] = []
            else:
                del previous[key]
            tracks[key].append([index, *center])
            current[key] = center
        previous = current
    return frame, tracks


def execute(db, action, p):
    if action == "state":
        return {"ocr": bool(shutil.which("tesseract")), "history": rows(db, "SELECT id,created FROM reports ORDER BY id DESC LIMIT 20")}
    if action == "delete":
        return {"removed": db.execute("DELETE FROM reports WHERE id=?", (int(p["id"]),)).rowcount}
    if action == "report":
        row = db.execute("SELECT result FROM reports WHERE id=?", (int(p["id"]),)).fetchone()
        if not row:
            raise Invalid("No report with that ID.")
        return json.loads(row[0])
    start = perf_counter()
    raw = base64.b64decode(field(p, "data", 7100000), validate=True)
    tracks = {}
    threshold = int(p.get("threshold", 145))
    if not 1 <= threshold <= 254:
        raise Invalid("Threshold must be between 1 and 254.")
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "GIF"]) as source:
            if source.width*source.height > 12000000:
                raise Invalid("Maximum 12 megapixels.")
            if source.format == "GIF":
                img, tracks = track(source, threshold)
            else:
                img = ImageOps.exif_transpose(source).convert("RGB")
    except (Image.DecompressionBombError, OSError, SyntaxError) as exc:
        raise Invalid("Choose a valid PNG, JPEG or GIF.") from exc
    if not tracks:
        img.thumbnail((1440, 1080))
    regions = identify(img, threshold)
    text = ""
    if p.get("ocr") is True:
        try:
            answer = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6"],
                                    input=encode(img), capture_output=True, check=True, timeout=15)
            text = answer.stdout.decode(errors="replace")[:5000]
        except (OSError, subprocess.SubprocessError) as exc:
            raise Invalid("English OCR unavailable or timed out. Install Tesseract or disable OCR.") from exc
    result = {"tracks": tracks, "size": img.size, "regions": regions, "text": text, "threshold": threshold,
              "milliseconds": round(1000*(perf_counter()-start))}
    result["id"] = db.execute("INSERT INTO reports(result) VALUES (?)", (json.dumps(result),)).lastrowid
    pen = ImageDraw.Draw(img)
    for path in tracks.values():
        if len(path) > 1:
            pen.line([(x, y) for _, x, y in path], fill="#21a384", width=3)
    for i, item in enumerate(regions, 1):
        pen.rectangle(item["box"], outline="#ef3371", width=2)
        pen.text(item["box"][:2], str(i), fill="#ff2266", stroke_width=1, stroke_fill="white")
    return {**result, "image": base64.b64encode(encode(img)).decode()}
