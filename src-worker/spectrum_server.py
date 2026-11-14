"""Local-only HTTP wrapper around spectrum.handle for browser testing without containers.

Run: uv run python src-worker/spectrum_server.py [port]   (listens on 127.0.0.1:8765 by default;
start the app with VITE_SPECTRUM_PORT set to that port)
GET /spectrum?ra=248.1675&dec=66.755&start=2026-07-01&end=2026-11-01
The deployed site runs the same handler inside the Cloudflare Container (worker.py /spectrum).
"""

import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import truststore

truststore.inject_into_ssl()

from spectrum import handle


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        if url.path != "/spectrum":
            status, body = 404, {"error": "Not found"}
        else:
            status, body = handle({k: v[0] for k, v in parse_qs(url.query).items()})
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format, *args):
        sys.stderr.write(f"spectrum: {format % args}\n")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
