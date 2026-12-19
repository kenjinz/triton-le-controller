// User data: renames, favourites, MIDI port/channel, last selection. Pure functions; `storage` is any object with
// getItem/setItem (window.localStorage in the browser). Mutators return a new object.

import { BANKS, parseCombiId } from './korg.js';

export const STORAGE_KEY = 'tritonle.v1';
export const SCHEMA_VERSION = 1;

export function defaultData() {
  return { version: SCHEMA_VERSION, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null };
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
  if (!isObject(raw) || (!isObject(raw.renames) && !Array.isArray(raw.favourites))) {
    throw new Error('Import failed: this is not a TRITON Le names file (no renames or favourites).');
  }
  return normalize(raw);
}
