# VISION — Visual inspection

**Local development version 0.3** · Muhammad Taimoor

Inspect PNG, JPEG or short animated GIFs with Pillow, NumPy and SciPy. Classify connected regions by geometry, track centers across frames and export annotated PNG and JSON. English OCR requires Tesseract with English data on PATH.

## Start locally

Use Python 3.12 with SQLite support. Run these commands in this repository.

    python -m venv .venv
    source .venv/bin/activate
    python -m pip install -r requirements.txt
    python server.py

On Windows PowerShell, replace the second command with **.\.venv\Scripts\Activate.ps1**.

Open [the local app](http://127.0.0.1:8103/). Set the PORT environment variable to change the port. Stop with Ctrl+C.

## Workspace pages

- `/` — Inspector
- `/reports` — Reports
- `/compare` — Compare

## Try it

Analyze the built-in sample without selecting a file. Enable OCR to read VISION 2026 if available.

## Architecture

- server.py serves the frontend and JSON API over loopback.
- service.py implements application logic. schema.sql creates version 1 tables in local-data/vision.db on startup.
- ui.html, app.js and style.css provide the separate frontend.
- Read current state with GET /api/state. Send JSON via POST to /api/analyze, /api/report, /api/delete. See test_api.py for examples.
- Run **python -m unittest -v** for real HTTP tests against temporary databases and **node --check app.js** for syntax checks.

## Boundaries

Single-user development server with no accounts, TLS or production isolation. Keep it on loopback. Use trusted sample data. Local data persists unencrypted across restarts. Do not commit local data or environments.

Use non-person images you own. Shape rules and nearest-center tracking are sensitive to motion and lighting. No trained object detector or MP4 support. GIFs accept up to 24 frames at 0.9 megapixels each. Reports store OCR text and coordinates, not original images.

## Next milestone

Evaluate a licensed local detector against annotated samples.

## Previous demo

The earlier standalone prototype remains in index.html with node test.mjs for its original smoke tests. It runs independently and does not use the new API. Use **python server.py** for the full local version.

## Release boundary

The Python server is the entry point for the local product. The legacy index.html is a separate browser example. Do not expose the loopback development server to public traffic. A public release requires user isolation, resource quotas, persistent storage, backups and monitoring.

Run `python -m unittest -v` and `node --check pages.js` before review.

## Browser unfinished-work recovery

Threshold changes recover after reload. Opt in to Keep selected image locally to retain an unfinished PNG/JPEG (up to 5 MiB) in IndexedDB; otherwise reselect the image. A successful analysis or Discard draft clears the matching draft. Saved reports still omit the original image. Drafts are unencrypted, local to the browser profile and not synced. Simultaneous edits to the same draft in multiple tabs may replace each other. Clear local data removes drafts as well as submitted records. Use only non-sensitive sample data.
