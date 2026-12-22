"""Exercise the real localhost API against a temporary directory."""
import hashlib
import http.client
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import serve
from config_store import ConfigStore, FILES, encode


class Handler(serve.Handler):
    def log_message(self, *args):
        pass


class ConfigTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.addCleanup(setattr, serve, 'CONFIG', serve.CONFIG)
        serve.CONFIG = ConfigStore(self.folder)
        server = serve.http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.port = server.server_port
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.data = dict(version=3, layers={}, korg={'banks': {}, 'categories': []}, programs={},
                         songs=[], activeSong=None, port=None, channel=4, favourites=[], renames={'A000': 'Đàn'},
                         lastSelected=None, footswitch={'next': None, 'prev': None}, view='combis',
                         listen={'input': None, 'phrase': 'note'}, layersOpen=[], theme=None)

    def request(self, body=None, origin=None, expected=200):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        headers = {'X-Triton-Config': '1', 'Content-Type': 'application/json'}
        if origin:
            headers['Origin'] = origin
        conn.request('GET' if body is None else 'POST', '/api/config',
                     json.dumps(body) if body is not None else None, headers)
        response = conn.getresponse()
        raw = response.read()
        conn.close()
        self.assertEqual(response.status, expected)
        return json.loads(raw) if expected == 200 else None

    def test_roundtrip(self):
        initial = self.request()
        self.assertIsNone(initial['data'])
        initial['data'] = self.data
        self.request(initial, origin='https://example.org', expected=403)
        self.assertFalse(list(self.folder.iterdir()))
        saved = self.request(initial)
        self.assertEqual(set(p.name for p in self.folder.iterdir()), set(FILES))
        self.request(initial, expected=409)
        serve.CONFIG = ConfigStore(self.folder)
        self.assertEqual(self.request(), dict(data=self.data, revision=saved['revision']))

    def test_interrupted_save_and_invalid_files(self):
        self.request(dict(revision=self.request()['revision'], data=self.data))
        (self.folder / '.pending.json').write_text(json.dumps({'songs.json': {
            'songs': [{'id': 's1', 'name': 'Song', 'steps': []}], 'activeSong': 's1'}}))
        self.assertEqual(self.request()['data']['activeSong'], 's1')
        self.assertFalse((self.folder / '.pending.json').exists())
        path = self.folder / 'songs.json'
        path.write_text('{')
        self.request(expected=500)
        self.assertEqual(path.read_text(), '{')

    def test_folder_from_before_audio_json_still_loads(self):
        saved = self.request(dict(revision=self.request()['revision'], data=self.data))
        (self.folder / 'audio.json').unlink()   # as written by a version without the Listen tab
        loaded = self.request()
        self.assertEqual(loaded['data']['listen'], {'input': None, 'phrase': 'note'})
        changed = dict(self.data, listen={'input': 'dev1', 'phrase': 'chord'})
        self.request(dict(revision=loaded['revision'], data=changed))
        self.assertEqual(json.loads((self.folder / 'audio.json').read_text('utf-8')), {'listen': changed['listen']})
        self.assertNotEqual(saved['revision'], self.request()['revision'])

    def test_folder_from_before_workspace_json_still_loads(self):
        self.request(dict(revision=self.request()['revision'], data=self.data))
        (self.folder / 'workspace.json').unlink()   # as written by a version without the Layers reopen / theme
        loaded = self.request()
        self.assertEqual(loaded['data']['layersOpen'], [])
        self.assertIsNone(loaded['data']['theme'])
        changed = dict(self.data, layersOpen=[{'id': 'A000', 'expanded': True}], theme='dark')
        self.request(dict(revision=loaded['revision'], data=changed))
        self.assertEqual(json.loads((self.folder / 'workspace.json').read_text('utf-8')),
                         {'layersOpen': [{'id': 'A000', 'expanded': True}], 'theme': 'dark'})

    def test_revision_ignores_defaults_for_missing_optional_files(self):
        # A folder saved by a server without workspace.json must keep its revision when a newer server adds the
        # defaults, or the browser reports a false "changed in another window" conflict after an update.
        self.request(dict(revision=self.request()['revision'], data=self.data))
        (self.folder / 'workspace.json').unlink()
        loaded = self.request()
        on_disk = {k: v for k, v in loaded['data'].items() if k not in ('layersOpen', 'theme')}
        self.assertEqual(loaded['revision'], hashlib.sha256(encode(on_disk)).hexdigest())

    def test_invalid_workspace_values_are_refused(self):
        revision = self.request()['revision']
        for bad in (dict(layersOpen='A000'), dict(theme='blue')):
            self.request(dict(revision=revision, data=dict(self.data, **bad)), expected=500)
        self.assertFalse(list(self.folder.iterdir()))


class SinglePortTest(unittest.TestCase):
    def test_second_server_on_same_port_fails(self):
        # Windows' SO_REUSEADDR let a stale server keep answering on the port a new start.bat also bound.
        first = serve.Server(('127.0.0.1', 0), Handler)
        self.addCleanup(first.server_close)
        with self.assertRaises(OSError):
            serve.Server(('127.0.0.1', first.server_port), Handler).server_close()


if __name__ == '__main__':
    unittest.main()
