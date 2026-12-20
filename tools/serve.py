"""Serve web/ on http://127.0.0.1:8765 with correct MIME types (Windows' registry can map .js to text/plain).

Also takes the Listen tab's recordings: POST /api/recordings?name=<file>.wav|.json saves into recordings/ (gitignored).
Only same-page requests can save: the custom X-Triton-Save header makes any other web site's request need a CORS
preflight, which this server never grants.
"""
import functools
import json
import os
import re
import subprocess
import webbrowser
import http.server
import sys
from pathlib import Path
from urllib.parse import urlparse, parse_qs

PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765
ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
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
