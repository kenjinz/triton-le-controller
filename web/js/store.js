// User data: renames, favourites, songs, footswitch bindings, MIDI port/channel, last selection, open tab, and the
// combination names synced from the Korg (per bank). Pure functions; `storage` is any object with
// getItem/setItem (window.localStorage in the browser). Mutators return a new object.

import { BANKS, parseCombiId } from './korg.js';
import { normalizeBinding } from './footswitch.js';
import { PHRASES } from './audio/sound.js';

export const STORAGE_KEY = 'tritonle.v1';
export const SCHEMA_VERSION = 3;   // 2: added `korg`; 3: added `layers` (my versions) and `programs`; older data loads unchanged

export function defaultData() {
  return {
    version: SCHEMA_VERSION, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null,
    songs: [], activeSong: null, footswitch: { next: null, prev: null }, view: 'combis',
    korg: { categories: [], banks: {} }, layers: {}, programs: {}, listen: { input: null, phrase: 'note' },
    layersOpen: [], theme: null,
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

const isValidCombi = c => isObject(c) && typeof c.name === 'string'
  && Number.isInteger(c.category) && c.category >= 0 && c.category <= 15;

// A bank is kept only whole: 128 valid entries and a readable sync time.
function normalizeKorg(raw) {
  const korg = { categories: [], banks: {} };
  if (!isObject(raw)) return korg;
  if (Array.isArray(raw.categories)) {
    korg.categories = raw.categories.slice(0, 16).map(c => (typeof c === 'string' ? c : ''));
  }
  if (isObject(raw.banks)) {
    for (const bank of BANKS) {
      const b = raw.banks[bank];
      if (isObject(b) && typeof b.syncedAt === 'string' && !Number.isNaN(Date.parse(b.syncedAt))
        && Array.isArray(b.combis) && b.combis.length === 128 && b.combis.every(isValidCombi)) {
        korg.banks[bank] = { syncedAt: b.syncedAt, combis: b.combis.map(c => ({ name: c.name, category: c.category })) };
      }
    }
  }
  return korg;
}

const PROGRAM_BANKS = ['A', 'B', 'C', 'D'];
// Allowed range per field; status is only INT (0) / Off (1) since those are the editable ones.
const OVERRIDE_RANGES = { program: [0, 127], bank: [0, 3], status: [0, 1], volume: [0, 127], transpose: [-24, 24],
  top: [0, 127], bottom: [0, 127] };
const isByte = v => Number.isInteger(v) && v >= 0 && v <= 255;

function normalizeOverrides(raw) {
  const out = {};
  if (!isObject(raw)) return out;
  for (let t = 1; t <= 8; t++) {
    const o = raw['t' + t];
    if (!isObject(o)) continue;
    const kept = {};
    for (const [f, [lo, hi]] of Object.entries(OVERRIDE_RANGES)) {
      if (Number.isInteger(o[f]) && o[f] >= lo && o[f] <= hi) kept[f] = o[f];
    }
    if (Object.keys(kept).length) out['t' + t] = kept;
  }
  return out;
}

// An entry is kept only whole: 352 bytes of base and a known `use`; junk inside overrides is dropped per field.
function normalizeLayers(raw) {
  const layers = {};
  if (!isObject(raw)) return layers;
  for (const [id, e] of Object.entries(raw)) {
    if (!parseCombiId(id) || !isObject(e)) continue;
    if (!Array.isArray(e.base) || e.base.length !== 352 || !e.base.every(isByte)) continue;
    if (e.use !== 'mine' && e.use !== 'original') continue;
    layers[id] = { base: [...e.base], overrides: normalizeOverrides(e.overrides), use: e.use };
  }
  return layers;
}

// A bank is kept only whole: 128 names and a readable read time.
function normalizePrograms(raw) {
  const programs = {};
  if (!isObject(raw)) return programs;
  for (const bank of PROGRAM_BANKS) {
    const b = raw[bank];
    if (isObject(b) && typeof b.readAt === 'string' && !Number.isNaN(Date.parse(b.readAt))
      && Array.isArray(b.names) && b.names.length === 128 && b.names.every(n => typeof n === 'string')) {
      programs[bank] = { readAt: b.readAt, names: [...b.names] };
    }
  }
  return programs;
}

// The Layers tab's open combinations, in order: valid ids once each; `expanded` defaults to true.
function normalizeLayersOpen(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const c of raw) {
    if (!isObject(c) || !parseCombiId(c.id) || seen.has(c.id)) continue;
    seen.add(c.id);
    list.push({ id: c.id, expanded: typeof c.expanded === 'boolean' ? c.expanded : true });
  }
  return list;
}

const normalizeTheme = raw => (raw === 'light' || raw === 'dark' ? raw : null);   // null: follow Windows

// Turn any parsed object into valid Data: unknown/invalid entries are dropped, missing fields defaulted.
export function normalize(raw) {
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
  if (['songs', 'layers', 'programs', 'listen'].includes(raw.view)) d.view = raw.view;
  if (isObject(raw.listen)) {
    d.listen = {
      input: typeof raw.listen.input === 'string' && raw.listen.input ? raw.listen.input : null,
      phrase: Object.hasOwn(PHRASES, raw.listen.phrase) ? raw.listen.phrase : 'note',
    };
  }
  d.korg = normalizeKorg(raw.korg);
  d.layers = normalizeLayers(raw.layers);
  d.programs = normalizePrograms(raw.programs);
  d.layersOpen = normalizeLayersOpen(raw.layersOpen);
  d.theme = normalizeTheme(raw.theme);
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

export function setKorgCategories(data, categories) {
  return { ...data, korg: { ...data.korg, categories: [...categories] } };
}

export function setKorgBank(data, bank, combis, syncedAt) {
  return { ...data, korg: { ...data.korg, banks: { ...data.korg.banks, [bank]: { syncedAt, combis: [...combis] } } } };
}

export function setLayer(data, id, entry) {
  return { ...data, layers: { ...data.layers, [id]: entry } };
}

export function discardLayer(data, id) {
  const layers = { ...data.layers };
  delete layers[id];
  return { ...data, layers };
}

export function setProgramBank(data, bank, names, readAt) {
  return { ...data, programs: { ...data.programs, [bank]: { readAt, names: [...names] } } };
}

export function setLayersOpen(data, list) {
  return { ...data, layersOpen: normalizeLayersOpen(list) };
}

export function setTheme(data, theme) {
  return { ...data, theme: normalizeTheme(theme) };
}

// Korg and program names are left out: they can always be read again from the Korg. Layers are the owner's work.
export function exportData(data) {
  // listen, layersOpen, theme: this PC's audio device and layout, not worth sharing
  const { korg, programs, listen, layersOpen, theme, ...rest } = data;
  return JSON.stringify(rest, null, 2);
}

// An imported file brings names, favourites, songs, layers and last selection; this PC keeps its MIDI port and
// channel, what was read from the Korg, its audio device, its open Layers and its theme.
export function importInto(current, imported) {
  const { port, channel, korg, programs, listen, layersOpen, theme } = current;
  return { ...imported, port, channel, korg, programs, listen, layersOpen, theme };
}

export function importData(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Import failed: the file is not valid JSON.');
  }
  if (!isObject(raw) || (!isObject(raw.renames) && !Array.isArray(raw.favourites) && !Array.isArray(raw.songs) && !isObject(raw.layers))) {
    throw new Error('Import failed: this is not a TRITON Le names file (no renames, favourites, songs or layers).');
  }
  return normalize(raw);
}
