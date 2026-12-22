"""Serve web/ on http://127.0.0.1:8765 with correct MIME types (Windows' registry can map .js to text/plain).

Also keeps the controller's settings in config/ (GET/POST /api/config, see config_store.py) and takes the Listen
tab's recordings: POST /api/recordings?name=<file>.wav|.json saves into recordings/ (gitignored).
Only same-page requests can save: the custom X-Triton-Save header makes any other web site's request need a CORS
preflight, which this server never grants.
"""
import functools
import json
import os
import re
import socket
import subprocess
import webbrowser
import http.server
import sys
from pathlib import Path
from urllib.parse import urlparse, parse_qs

from config_store import ConfigStore, Conflict, encode

# Web MIDI needs Chrome or Edge. Chrome first; then Edge; then whatever the default browser is.
BROWSERS = [
    Path(os.environ.get(var, "")) / "Google" / "Chrome" / "Application" / "chrome.exe"
    for var in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA") if os.environ.get(var)
] + [
    Path(os.environ.get(var, "")) / "Microsoft" / "Edge" / "Application" / "msedge.exe"
    for var in ("PROGRAMFILES(X86)", "PROGRAMFILES") if os.environ.get(var)
]


def open_browser(url):
    for exe in BROWSERS:
        if exe.is_file():
            try:
                subprocess.Popen([str(exe), url])
                return
            except OSError:
                pass
    webbrowser.open(url)


PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765
ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
CONFIG = ConfigStore(ROOT / "config")
RECORDINGS = Path(os.environ.get("TRITON_RECORDINGS") or ROOT / "recordings")   # override: tests
MAX_BYTES = 64 * 1024 * 1024
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.(wav|json)$")


def check_upload(name, body):
    """Return an error text, or None when the file may be saved."""
    m = NAME.match(name or "")
    if not m or ".." in name:
        return "bad file name"
    if m.group(1) == "wav":
        if len(body) < 44 or body[:4] != b"RIFF" or body[8:12] != b"WAVE":
            return "not a WAV file"
    else:
        try:
            json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return "not JSON"
    return None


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


    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
                      ".json": "application/json", ".webmanifest": "application/manifest+json",
                      ".svg": "image/svg+xml"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _reply(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path == '/api/config':
            return self.config_request()
        url = urlparse(self.path)
        if url.path != "/api/recordings":
            return self._reply(404, {"error": "not found"})
        if self.headers.get("X-Triton-Save") != "1":
            return self._reply(403, {"error": "missing header"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self._reply(413, {"error": "bad size"})
        body = self.rfile.read(length)
        name = (parse_qs(url.query).get("name") or [""])[0]
        error = check_upload(name, body)
        if error:
            return self._reply(400, {"error": error})
        RECORDINGS.mkdir(exist_ok=True)
        (RECORDINGS / name).write_bytes(body)
        return self._reply(200, {"path": f"recordings/{name}"})


class Server(http.server.ThreadingHTTPServer):
    """Owns its port alone. On Windows, SO_REUSEADDR lets a second server bind a port that is in use, and the
    browser then keeps talking to the older (possibly outdated) one, so reuse is off and the port is exclusive."""
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


if __name__ == "__main__":
    handler = functools.partial(Handler, directory=str(WEB))
    try:
        server = Server(("127.0.0.1", PORT), handler)
    except OSError:
        print(f"Port {PORT} is already in use: another TRITON Le controller window is probably still open.\n"
              f"Close every controller window, then start it again.")
        sys.exit(1)
    with server as httpd:
        url = f"http://localhost:{PORT}/"
        print(f"TRITON Le controller: {url}   (close this window to stop)")
        if "--no-browser" not in sys.argv:
            open_browser(url)
        httpd.serve_forever()
