// Listen tab helpers: the test phrases the app plays on the Korg, the WAV file it saves, the level check, and names.
// Pure functions, no browser APIs.

import { noteMessages } from '../korg.js';

// Each phrase: notes as [midi note, start ms, length ms]; `tail` = how long to keep recording after the last note-off
// (the release and the effects' reverb). Velocity is fixed so recordings of different sounds compare fairly.
export const PHRASES = Object.freeze({
  note: { label: 'One note (C4)', notes: [[60, 0, 1500]], tail: 2000 },
  chord: { label: 'Chord (C major, C4–G4)', notes: [[60, 0, 2000], [64, 0, 2000], [67, 0, 2000]], tail: 2500 },
  range: { label: 'Low, middle, high (C2, C4, C6)', notes: [[36, 0, 1200], [60, 1500, 1200], [84, 3000, 1200]], tail: 2000 },
  hold: { label: 'Long note (C4, 5 s)', notes: [[60, 0, 5000]], tail: 3000 },
});
export const VELOCITY = 100;
export const PRE_ROLL_MS = 300;   // recording starts this long before the first note, so the attack is never cut

// [{ at: ms from the first note, bytes }] in time order, note-offs before note-ons at the same moment.
export function phraseEvents(channel, key, velocity = VELOCITY) {
  const phrase = PHRASES[key];
  if (!phrase) throw new RangeError(`Unknown phrase: ${key}`);
  const events = [];
  for (const [note, start, length] of phrase.notes) {
    const [on, off] = noteMessages(channel, note, velocity);
    events.push({ at: start, bytes: on }, { at: start + length, bytes: off });
  }
  const isOff = b => (b[0] & 0xF0) === 0x80;
  return events.sort((a, b) => a.at - b.at || Number(isOff(b.bytes)) - Number(isOff(a.bytes)));
}

// Total recording length in ms: pre-roll + last note-off + tail.
export function phraseDuration(key) {
  const phrase = PHRASES[key];
  if (!phrase) throw new RangeError(`Unknown phrase: ${key}`);
  const end = Math.max(...phrase.notes.map(([, start, length]) => start + length));
  return PRE_ROLL_MS + end + phrase.tail;
}

// 16-bit PCM WAV from one Float32Array per channel (same length), samples in -1..1 (clipped).
export function encodeWav(channels, sampleRate) {
  if (!channels.length) throw new RangeError('No channels');
  const frames = channels[0].length;
  const count = channels.length;
  const dataBytes = frames * count * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const ascii = (at, s) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  ascii(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, count, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * count * 2, true);
  v.setUint16(32, count * 2, true); v.setUint16(34, 16, true);
  ascii(36, 'data'); v.setUint32(40, dataBytes, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i] || 0));
      v.setInt16(at, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7FFF), true);
      at += 2;
    }
  }
  return new Uint8Array(buf);
}

const toDb = x => (x > 0 ? 20 * Math.log10(x) : -Infinity);

// Peak and RMS over all channels, in dBFS.
export function levels(channels) {
  let peak = 0, sum = 0, n = 0;
  for (const ch of channels) {
    for (const s of ch) {
      const a = Math.abs(s);
      if (a > peak) peak = a;
      sum += s * s;
      n++;
    }
  }
  return { peakDb: toDb(peak), rmsDb: toDb(n ? Math.sqrt(sum / n) : 0) };
}

export const SILENT_DB = -55;   // a peak below this: no sound came in (cables, input gain, or a silent sound)
export const CLIP_DB = -0.3;    // a peak above this: the input clipped, turn the QUAD-CAPTURE gain down

// What the level says about the cabling and gain, as a short sentence for the owner.
export function levelVerdict({ peakDb }) {
  if (peakDb < SILENT_DB) return { kind: 'silent', text: 'No sound came in. Check the cables from the Korg\'s OUTPUT L/MONO and R to the QUAD-CAPTURE inputs, and the input gain knobs.' };
  if (peakDb > CLIP_DB) return { kind: 'clipped', text: 'Too loud: the recording clipped. Turn the QUAD-CAPTURE input gain down a little and record again.' };
  if (peakDb < -30) return { kind: 'quiet', text: 'Very quiet. Turn the QUAD-CAPTURE input gain (or the Korg\'s volume) up a little.' };
  return { kind: 'ok', text: 'Level OK.' };
}

// "A001 Piano Pad" → "2026-12-20_1405_A001_Piano-Pad_chord.wav" (safe on Windows, sorts by time).
export function recordingFileName(label, phraseKey, when = new Date()) {
  const p2 = n => String(n).padStart(2, '0');
  const stamp = `${when.getFullYear()}-${p2(when.getMonth() + 1)}-${p2(when.getDate())}_${p2(when.getHours())}${p2(when.getMinutes())}${p2(when.getSeconds())}`;
  const safe = String(label || 'unknown').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'unknown';
  return `${stamp}_${safe}_${phraseKey}.wav`;
}

// Min/max per pixel column for drawing a waveform of `width` columns from one channel.
export function waveformColumns(samples, width) {
  const cols = [];
  const per = samples.length / width;
  for (let x = 0; x < width; x++) {
    let lo = 0, hi = 0;
    const end = Math.min(samples.length, Math.floor((x + 1) * per));
    for (let i = Math.floor(x * per); i < end; i++) {
      if (samples[i] < lo) lo = samples[i];
      if (samples[i] > hi) hi = samples[i];
    }
    cols.push([lo, hi]);
  }
  return cols;
}

// The saved input if still present, else the first whose name mentions QUAD-CAPTURE, else the first, else null.
// (Windows names it e.g. "IN (QUAD-CAPTURE)"; labels are empty until audio permission is granted.)
export function pickAudioInput(inputs, savedId) {
  return inputs.find(i => i.deviceId === savedId)
    ?? inputs.find(i => /QUAD-CAPTURE/i.test(i.label))
    ?? inputs.find(i => i.deviceId !== 'default' && i.deviceId !== 'communications')
    ?? inputs[0] ?? null;
}
