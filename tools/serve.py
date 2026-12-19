"""Serve web/ on http://127.0.0.1:8765 with correct MIME types (Windows' registry can map .js to text/plain)."""
import functools
import subprocess
import webbrowser
import http.server
import sys
from pathlib import Path

PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765
WEB = Path(__file__).resolve().parent.parent / "web"


class Handler(http.server.SimpleHTTPRequestHandler):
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
