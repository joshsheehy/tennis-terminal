#!/usr/bin/env python3
"""Local receiver for collect.js: saves each posted chunk as <folder>/<name>.json.

  python3 -I receiver.py <folder> <port> <token>

collect.js asks GET /hello first and only starts if the token matches, so it never pours data into some other
program that happens to own the port. Binds 127.0.0.1 only and exits if the port is taken.
"""
import json, os, re, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

out, port, token = sys.argv[1], int(sys.argv[2]), sys.argv[3]
os.makedirs(out, exist_ok=True)

class H(BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', 'https://www.atptour.com')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'content-type')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
    def do_OPTIONS(self):
        self.send_response(204); self._cors(); self.end_headers()
    def do_GET(self):
        self.send_response(200); self._cors(); self.send_header('Content-Type', 'application/json'); self.end_headers()
        self.wfile.write(json.dumps({'receiver': 'tenniscuts-rank-breakdowns', 'token': token}).encode())
    def do_POST(self):
        name = os.path.basename(self.path.strip('/'))
        if not re.fullmatch(r'(dir|bd)-[a-z]+(-\d+)?', name):
            self.send_response(400); self._cors(); self.end_headers(); return
        body = self.rfile.read(int(self.headers.get('content-length', 0)))
        with open(os.path.join(out, name + '.json'), 'wb') as f:
            f.write(body)
        self.send_response(200); self._cors(); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self, *a):
        pass

HTTPServer(('127.0.0.1', port), H).serve_forever()
