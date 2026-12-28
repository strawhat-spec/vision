"""Loopback-only HTTP adapter. Each checkout owns its database."""
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sqlite3

import service

ROOT = Path(__file__).resolve().parent
ASSETS = {"/": ("ui.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/style.css": ("style.css", "text/css")}
ASSETS["/reports"] = ("reports.html", "text/html")
ASSETS["/compare"] = ("compare.html", "text/html")
ASSETS["/pages.js"] = ("pages.js", "text/javascript")
LIMIT = 8 * 1024 * 1024


def database(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data, mime="application/json"):
        if not isinstance(data, bytes):
            data = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(data)

    def handle_request(self):
        port = self.server.server_port
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        if host not in (f"localhost:{port}", f"127.0.0.1:{port}") or origin not in (None, "http://" + host):
            return self.respond(403, {"error": "Use the local address."})
        if self.command == "GET" and self.path in ASSETS:
            filename, mime = ASSETS[self.path]
            return self.respond(200, (ROOT / filename).read_bytes(), mime)
        if self.path == "/api/state" and self.command == "GET":
            action = "state"
        elif self.command == "POST" and self.path in service.ROUTES:
            action = service.ROUTES[self.path]
        else:
            return self.respond(404, {"error": "Unknown route"})
        try:
            payload = {}
            if self.command == "POST":
                if self.headers.get_content_type() != "application/json":
                    return self.respond(415, {"error": "Expected JSON."})
                size = int(self.headers.get("Content-Length", 0))
                if not 0 < size <= LIMIT:
                    return self.respond(413, {"error": "Request must be between 1 byte and 8 MiB."})
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict):
                    raise ValueError
            with closing(database(self.server.path)) as db, db:
                if self.command == "POST":
                    db.execute("BEGIN IMMEDIATE")
                result = service.execute(db, action, payload)
        except service.Invalid as e:
            return self.respond(422, {"error": str(e)})
        except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
            return self.respond(400, {"error": "Invalid request. Check field names, types and sizes."})
        except sqlite3.IntegrityError:
            return self.respond(409, {"error": "Duplicate or conflicting record."})
        except Exception:
            return self.respond(500, {"error": "Processing failed. Check local dependencies and storage."})
        self.respond(200, result)

    do_GET = do_POST = handle_request


def create(port, path):
    with closing(database(path)) as db:
        db.executescript((ROOT / "schema.sql").read_text())
    http = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    http.path = path
    return http


if __name__ == "__main__":
    folder = ROOT / "local-data"
    folder.mkdir(mode=0o700, exist_ok=True)
    with create(int(os.getenv("PORT", service.PORT)), folder / "vision.db") as server:
        print(f"Open http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()
