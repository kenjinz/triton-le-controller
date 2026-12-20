"""Serve web/ on http://127.0.0.1:8765 with correct MIME types (Windows' registry can map .js to text/plain)."""
import functools
import subprocess
import webbrowser
import http.server
import json
from config_store import ConfigStore, Conflict, encode
import sys
from pathlib import Path

PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765
WEB = Path(__file__).resolve().parent.parent / "web"
CONFIG = ConfigStore(WEB.parent / "config")


class Handler(http.server.SimpleHTTPRequestHandler):
    def config_request(self):
        host = self.headers.get('Host')
        port = self.server.server_port
        if (host not in (f'localhost:{port}', f'127.0.0.1:{port}')
                or self.headers.get('X-Triton-Config') != '1'
                or self.headers.get('Origin', f'http://{host}') != f'http://{host}'):
            self.send_error(403)
            return
        try:
            if self.command == 'GET':
                result = CONFIG.load()
            else:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 8 * 1024 * 1024 or self.headers.get_content_type() != 'application/json':
                    self.send_error(400)
                    return
                body = json.loads(self.rfile.read(length))
                result = {'revision': CONFIG.save(body['revision'], body['data'])}
            payload = encode(result)
        except Conflict:
            self.send_error(409)
            return
        except (ValueError, TypeError, KeyError, OSError, RecursionError):
            self.send_error(500, 'Cannot read or save controller configuration')
            return
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == '/api/config':
            return self.config_request()
        return super().do_GET()

    def do_POST(self):
        if self.path != '/api/config':
            self.send_error(404)
            return
        self.config_request()

    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
                      ".json": "application/json", ".webmanifest": "application/manifest+json",
                      ".svg": "image/svg+xml"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    handler = functools.partial(Handler, directory=str(WEB))
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as httpd:
        url = f"http://localhost:{PORT}/"
        print(f"TRITON Le controller: {url}   (close this window to stop)")
        if "--no-browser" not in sys.argv:
            try:  # Edge (Web MIDI needs Edge or Chrome); fall back to the default browser
                subprocess.Popen(["cmd", "/c", "start", "", "msedge", url])
            except OSError:
                webbrowser.open(url)
        httpd.serve_forever()
