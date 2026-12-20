import { STORAGE_KEY, loadData, saveData, normalize } from './store.js';

const MIGRATED = STORAGE_KEY + '.migrated';
const BACKUP = STORAGE_KEY + '.before-migration';
const PENDING = STORAGE_KEY + '.pending';
const UNSAVED = STORAGE_KEY + '.unsaved';
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Import this browser once. Existing file entries win conflicts. Keep the
// original browser snapshot so conflicting versions can still be recovered.
export function migrate(disk, browser) {
  if (!disk) return browser;
  const songs = new Set(disk.songs.map(s => s.id));
  return {
    ...disk,
    renames: { ...browser.renames, ...disk.renames },
    favourites: [...new Set([...disk.favourites, ...browser.favourites])],
    songs: [...disk.songs, ...browser.songs.filter(s => !songs.has(s.id))],
    activeSong: disk.activeSong ?? browser.activeSong,
    layers: { ...browser.layers, ...disk.layers },
    korg: {
      categories: disk.korg.categories.length ? disk.korg.categories : browser.korg.categories,
      banks: { ...browser.korg.banks, ...disk.korg.banks },
    },
    programs: { ...browser.programs, ...disk.programs },
  };
}

async function request(body) {
  const headers = { 'X-Triton-Config': '1' };
  const options = { headers, cache: 'no-store' };
  if (body) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await fetch('/api/config', options);
  if (!response.ok) throw new Error(response.status === 409 ? 'conflict' : 'unavailable');
  return response.json();
}

export async function connectConfig(storage, status, api = request) {
  let data = loadData(storage);
  let revision, saving = false, dirty = false, stopped = false, conflict = false, timer;
  const fallback = 'Using browser storage only. Check the local server and config files.';
  function fail(error) {
    stopped = true;
    if (error.message === 'conflict') {
      conflict = true;
      try {
        saveConflict();
      } catch { /* Keep the pending browser copy if the backup does not fit. */ }
      status('Config changed in another window. Export your edits, then reload to use the saved files.', true);
    } else {
      status(fallback, true);
    }
  }

  function saveConflict() {
    storage.setItem(UNSAVED, JSON.stringify(data));
    storage.removeItem(PENDING);
    storage.setItem(MIGRATED, '1');
  }

  async function flush() {
    clearTimeout(timer);
    if (saving || stopped || !dirty) return;
    saving = true;
    try {
      while (dirty) {
        dirty = false;
        const result = await api({ revision, data });
        revision = result.revision;
        if (dirty) storage.setItem(PENDING, revision);
      }
      storage.removeItem(PENDING);
      storage.setItem(MIGRATED, '1');
      status('Saved locally');
    } catch (error) {
      fail(error);
    } finally {
      saving = false;
    }
  }

  function save(next) {
    data = next;
    try {
      saveData(storage, data);
      if (stopped) {
        if (conflict) saveConflict();
        else storage.setItem(PENDING, revision ?? 'offline');
        return;
      }
      storage.setItem(PENDING, revision);
    } catch {
      if (stopped) status('Storage unavailable. Export your edits before closing.', true);
    }
    if (stopped) return;
    dirty = true;
    status('Saving…');
    // Coalesce slider events. The browser copy is synchronous for quick exits.
    clearTimeout(timer);
    timer = setTimeout(flush, 180);
  }

  try {
    const snapshot = await api();
    revision = snapshot.revision;
    const disk = snapshot.data && normalize(snapshot.data);
    const pending = storage.getItem(PENDING);
    if (disk && pending && pending !== revision && !equal(data, disk)) throw new Error('conflict');
    const first = !storage.getItem(MIGRATED);
    if (first && storage.getItem(STORAGE_KEY) && !storage.getItem(BACKUP)) {
      storage.setItem(BACKUP, storage.getItem(STORAGE_KEY));
    }
    if (!pending && disk) data = first ? migrate(disk, data) : disk;
    if (!equal(data, disk)) {
      save(data);
      await flush();
    } else {
      saveData(storage, data);
      storage.removeItem(PENDING);
      storage.setItem(MIGRATED, '1');
      status('Loaded from config');
    }
  } catch (error) {
    fail(error);
  }
  return { data, save, flush };
}
