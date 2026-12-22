"""Local controller configuration. All paths are fixed and outside the web root."""
import hashlib
import json
import os
import threading

FILES = {
    'korg-names.json': ('korg', 'programs'),
    'layer-edits.json': ('layers',),
    'songs.json': ('songs', 'activeSong'),
    'settings.json': ('version', 'renames', 'favourites', 'port', 'channel',
                      'lastSelected', 'footswitch', 'view'),
    'audio.json': ('listen',),
    'workspace.json': ('layersOpen', 'theme'),
}
# Files added after config/ first existed: a folder without them still loads, with these values.
OPTIONAL = {
    'audio.json': {'listen': {'input': None, 'phrase': 'note'}},
    'workspace.json': {'layersOpen': [], 'theme': None},
}
LOCK = threading.Lock()


class Conflict(Exception):
    pass


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2).encode('utf-8')


def replace(path, value):
    tmp = path.with_suffix('.tmp')
    with tmp.open('wb') as stream:
        stream.write(encode(value))
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(path)


def validate(data):
    if not isinstance(data, dict) or data.keys() != {key for keys in FILES.values() for key in keys}:
        raise ValueError('Unexpected configuration fields')
    if data['version'] != 3 or not all(isinstance(data[k], dict) for k in
                                      ('korg', 'programs', 'layers', 'renames', 'footswitch')):
        raise ValueError('Invalid configuration')
    if not all(isinstance(data[k], list) for k in ('songs', 'favourites', 'layersOpen')):
        raise ValueError('Invalid list')
    if data['theme'] not in (None, 'light', 'dark'):
        raise ValueError('Invalid theme')


class ConfigStore:
    def __init__(self, directory):
        self.directory = directory
        self.pending = directory / '.pending.json'

    def _finish(self, updates):
        for name, keys in FILES.items():
            if name in updates:
                if set(updates[name]) != set(keys):
                    raise ValueError('Invalid pending data')
                replace(self.directory / name, updates[name])
        self.pending.unlink()

    def _load(self):
        # Complete an interrupted multi-file save before serving another snapshot.
        if self.pending.exists():
            self._finish(json.loads(self.pending.read_text('utf-8')))
        data = {}
        for name, keys in FILES.items():
            path = self.directory / name
            if path.exists():
                part = json.loads(path.read_text('utf-8-sig'))
                if not isinstance(part, dict) or part.keys() != set(keys):
                    raise ValueError('Invalid configuration file')
                data.update(part)
        # The revision covers only what is on disk, so filling in defaults for optional files a newer version added
        # does not look like a change made in another window.
        revision = hashlib.sha256(encode(data)).hexdigest()
        if data:
            for name, defaults in OPTIONAL.items():
                if not (self.directory / name).exists():
                    data.update(defaults)
            validate(data)
        return {'revision': revision, 'data': data or None}

    def load(self):
        with LOCK:
            return self._load()

    def save(self, revision, data):
        validate(data)
        with LOCK:
            current = self._load()
            if current['revision'] != revision:
                raise Conflict()
            old = current['data'] or {}
            updates = {name: {k: data[k] for k in keys} for name, keys in FILES.items()
                       if any(k not in old or data[k] != old[k] for k in keys)}
            if updates:
                self.directory.mkdir(parents=True, exist_ok=True)
                replace(self.pending, updates)
                self._finish(updates)
            return self._load()['revision']
