// Layer rules: pure helpers for the Layers tab (no DOM, no MIDI).
import { parseTimbres, withTimbre } from './korg-sysex.js';

export const KEYS = { low: 36, high: 96 };   // TRITON Le 61 keyboard: C2 .. C7

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = n => `${NOTES[n % 12]}${Math.floor(n / 12) - 1}`;

const FIELDS = ['program', 'bank', 'status', 'volume', 'transpose', 'top', 'bottom'];

export function applyOverrides(base, overrides) {
  let rec = base;
  for (let t = 1; t <= 8; t++) {
    const o = overrides?.[`t${t}`];
    if (!o) continue;
    const fields = {};
    for (const f of FIELDS) if (Number.isInteger(o[f])) fields[f] = o[f];
    if (Object.keys(fields).length) rec = withTimbre(rec, t, fields);
  }
  return rec === base ? base.slice() : rec;
}

export function setOverride(overrides, t, field, value) {
  const key = `t${t}`;
  return { ...overrides, [key]: { ...overrides[key], [field]: value } };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function clampField(timbre, field, value) {
  switch (field) {
    case 'volume': case 'program': return clamp(value, 0, 127);
    case 'transpose': return clamp(value, -24, 24);
    case 'top': return clamp(value, timbre.bottom ?? 0, 127);
    case 'bottom': return clamp(value, 0, timbre.top ?? 127);
    case 'status': return clamp(value, 0, 1);
    case 'bank': return clamp(value, 0, 3);
    default: return value;
  }
}

const playsFromKeys = (t, globalChannel) => t.channel === 16 || t.channel === globalChannel - 1;

export function isEditable(timbre, globalChannel) {
  if (timbre.status === 2 || timbre.status === 3) return { editable: false, reason: 'external – no sound' };
  if (timbre.status === 0 && !playsFromKeys(timbre, globalChannel)) {
    return { editable: false, reason: 'other channel – not played from the keys' };
  }
  return { editable: true, reason: null };
}

const pad3 = n => String(n).padStart(3, '0');

export function programLabel(bank, program, programs) {
  if (bank >= 4) return `GM ${pad3(program)}`;
  const letter = 'ABCD'[bank];
  const name = programs?.[letter]?.names?.[program]?.trim();
  return name ? `${letter}${pad3(program)} ${name}` : `${letter}${pad3(program)}`;
}

export function transposeLabel(st) {
  if (st % 12 === 0) return `oct ${st > 0 ? '+' : ''}${st / 12}`;
  return `${st > 0 ? '+' : ''}${st} st`;
}

const PALETTE = ['#e6572e', '#2e9be6', '#3fb950', '#d6a31c', '#a855f7', '#14b8a6', '#ec4899', '#8b8f98'];

export function zoneColours(timbres, globalChannel) {
  const seen = new Map();
  return timbres.map(t => {
    if (t.status !== 0 || !playsFromKeys(t, globalChannel)) return null;
    const key = `${t.bottom}-${t.top}`;
    if (!seen.has(key)) seen.set(key, PALETTE[seen.size % PALETTE.length]);
    return seen.get(key);
  });
}

export function throttle(send, ms) {
  let timer = null, pending = false, latest;
  const arm = () => { timer = setTimeout(tick, ms); };
  function tick() {
    timer = null;
    if (pending) { pending = false; send(latest); arm(); }
  }
  return {
    push(value) {
      if (timer === null) { send(value); arm(); } else { latest = value; pending = true; }
    },
    flush() { if (pending) { pending = false; send(latest); } },
    cancel() { pending = false; if (timer !== null) { clearTimeout(timer); timer = null; } },
  };
}
