"""Shared JSON request handling for the worker's private HTTP endpoints."""

import json
import logging
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

LOG = logging.getLogger(__name__)


class JsonHandler(BaseHTTPRequestHandler):
    """Answer every request with JSON, including unexpected failures."""

    @property
    def route(self):
        return urlparse(self.path).path

    @property
    def query(self):
        return {
            key: values[0]
            for key, values in parse_qs(urlparse(self.path).query).items()
        }

    def respond(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def dispatch(self, handler):
        try:
            handler()
        except Exception:
            LOG.exception("Unhandled %s %s", self.command, self.route)
            self.respond(500, {"error": "Internal error"})
