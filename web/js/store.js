// User data: renames, favourites, songs, footswitch bindings, MIDI port/channel, last selection, open tab. Pure functions; `storage` is any object with
// getItem/setItem (window.localStorage in the browser). Mutators return a new object.

import { BANKS, parseCombiId } from './korg.js';
import { normalizeBinding } from './footswitch.js';

export const STORAGE_KEY = 'tritonle.v1';
export const SCHEMA_VERSION = 1;

export function defaultData() {
  return {
    version: SCHEMA_VERSION, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null,
    songs: [], activeSong: null, footswitch: { next: null, prev: null }, view: 'combis',
  };
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function korgOrder(a, b) {
  const pa = parseCombiId(a), pb = parseCombiId(b);
  return BANKS.indexOf(pa.bank) - BANKS.indexOf(pb.bank) || pa.number - pb.number;
}

function normalizeChannel(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 4;
  return Math.min(16, Math.max(1, Math.round(value)));
}

function normalizeSongs(list) {
  const seen = new Set();
  const songs = [];
  for (const s of list) {
    if (!isObject(s) || typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    seen.add(s.id);
    songs.push({
      id: s.id,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim() : 'Untitled song',
      steps: Array.isArray(s.steps) ? s.steps.filter(id => parseCombiId(id)) : [],
    });
  }
  return songs;
}

// Turn any parsed object into valid Data: unknown/invalid entries are dropped, missing fields defaulted.
function normalize(raw) {
  const d = defaultData();
  if (isObject(raw.renames)) {
    for (const [id, name] of Object.entries(raw.renames)) {
      if (parseCombiId(id) && typeof name === 'string' && name.trim()) d.renames[id] = name.trim();
    }
  }
  if (Array.isArray(raw.favourites)) {
    d.favourites = [...new Set(raw.favourites.filter(id => parseCombiId(id)))].sort(korgOrder);
  }
  if (typeof raw.port === 'string') d.port = raw.port;
  if ('channel' in raw) d.channel = normalizeChannel(raw.channel);
  if (parseCombiId(raw.lastSelected)) d.lastSelected = raw.lastSelected;
  if (Array.isArray(raw.songs)) d.songs = normalizeSongs(raw.songs);
  if (d.songs.some(s => s.id === raw.activeSong)) d.activeSong = raw.activeSong;
  if (isObject(raw.footswitch)) {
    d.footswitch = { next: normalizeBinding(raw.footswitch.next), prev: normalizeBinding(raw.footswitch.prev) };
  }
  if (raw.view === 'songs') d.view = 'songs';
  return d;
}

export function loadData(storage) {
  let raw;
  try {
    raw = JSON.parse(storage.getItem(STORAGE_KEY));
  } catch {
    return defaultData();
  }
  return isObject(raw) ? normalize(raw) : defaultData();
}

export function saveData(storage, data) {
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function setRename(data, id, name) {
  const renames = { ...data.renames };
  const trimmed = (name ?? '').trim();
  if (trimmed) renames[id] = trimmed;
  else delete renames[id];
  return { ...data, renames };
}

export function toggleFavourite(data, id) {
  const has = data.favourites.includes(id);
  const favourites = has ? data.favourites.filter(f => f !== id) : [...data.favourites, id].sort(korgOrder);
  return { ...data, favourites };
}

export function exportData(data) {
  return JSON.stringify(data, null, 2);
}

export function importData(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Import failed: the file is not valid JSON.');
  }
  if (!isObject(raw) || (!isObject(raw.renames) && !Array.isArray(raw.favourites) && !Array.isArray(raw.songs))) {
    throw new Error('Import failed: this is not a TRITON Le names file (no renames, favourites or songs).');
  }
  return normalize(raw);
}
