"""Local-only HTTP wrapper around spectrum.handle for browser testing without containers.

Run: uv run python src/backend/spectrum_server.py [port]   (listens on 127.0.0.1:8765 by default;
start the app with VITE_SPECTRUM_PORT set to that port)
GET /spectrum?ra=248.1675&dec=66.755&start=2026-07-01&end=2026-11-01
The deployed site runs the same handler inside the Cloudflare Container (worker.py /spectrum).
"""

import sys
from http.server import ThreadingHTTPServer

import truststore

truststore.inject_into_ssl()

from serving import JsonHandler
from spectrum import handle


class Handler(JsonHandler):
    def do_GET(self):
        self.dispatch(self.get)

    def get(self):
        if self.route != "/spectrum":
            self.respond(404, {"error": "Not found"})
            return
        self.respond(*handle(self.query))

    def log_message(self, format, *args):
        sys.stderr.write(f"spectrum: {format % args}\n")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
