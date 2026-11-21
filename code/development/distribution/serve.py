#!/usr/bin/env python3
"""Two exact static endpoints only. No repository, traversal or directory listing."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil

ARCHIVE = 'augment-linux-0.12.0-alpha-917763f2e4be6285.tar.gz'


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'

    def parse_request(self):
        # BaseHTTPRequestHandler normalizes leading //; reject before that normalization.
        raw = self.raw_requestline.split()
        self.exact_target = raw[1] if len(raw) > 1 else b''
        return super().parse_request()

    def serve(self, head=False):
        names = {b'/bootstrap.sh': ('bootstrap.sh', 'text/x-shellscript; charset=utf-8'),
                 ('/' + ARCHIVE).encode(): (ARCHIVE, 'application/gzip')}
        item = names.get(self.exact_target)
        if item is None:
            self.send_error(404); return
        path = self.server.root / item[0]
        if path.is_symlink() or not path.is_file():
            self.send_error(404); return
        with path.open('rb') as f:
            self.send_response(200)
            self.send_header('Content-Type', item[1])
            self.send_header('Content-Length', str(path.stat().st_size))
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Cache-Control', 'no-store' if item[0] == 'bootstrap.sh' else 'public, max-age=31536000, immutable')
            self.end_headers()
            if not head: shutil.copyfileobj(f, self.wfile)

    def do_GET(self): self.serve()
    def do_HEAD(self): self.serve(head=True)
    def do_POST(self): self.send_error(405)
    def do_PUT(self): self.send_error(405)
    def do_DELETE(self): self.send_error(405)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--bind', required=True)
    parser.add_argument('--port', type=int, required=True)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.bind, args.port), Handler)
    server.root = args.root.resolve()
    server.serve_forever()


if __name__ == '__main__':
    main()
