// Songs: an ordered list of combination steps (repeats allowed), e.g. A001 B008 C100 A001 C100 B008.
// Pure functions. A song only stores references to combinations; nothing is ever written to the Korg.

import { combiId } from './korg.js';

const TOKEN = /^([ABC])0*(\d{1,3})$/i;

// "A1, a01 B008 > c100" -> { steps: ['A001', 'A001', 'B008', 'C100'], invalid: [] }.
// Separators: spaces, commas, semicolons, '>', arrows. Numbers 0-127; leading zeros optional.
export function parseSteps(text) {
  const steps = [];
  const invalid = [];
  for (const token of String(text ?? '').split(/[\s,;>→]+/).filter(Boolean)) {
    const m = TOKEN.exec(token);
    const number = m ? Number(m[2]) : NaN;
    if (m && number <= 127) steps.push(combiId(m[1].toUpperCase(), number));
    else invalid.push(token);
  }
  return { steps, invalid };
}

export function formatSteps(steps) {
  return steps.join(' ');
}

// Step position after pressing Next (+1) / Previous (-1). -1 means "not started": Next then goes to step 0.
// Stops at the ends instead of wrapping, so an extra press at the end of a song can't jump back to the start.
export function stepPosition(position, delta, length) {
  if (!length) return -1;
  if (position < 0) return delta > 0 ? 0 : -1;
  return Math.min(length - 1, Math.max(0, position + delta));
}

export function newSong(id, name = 'New song') {
  return { id, name, steps: [] };
}

export function updateSong(songs, id, changes) {
  return songs.map(s => (s.id === id ? { ...s, ...changes } : s));
}

export function deleteSong(songs, id) {
  return songs.filter(s => s.id !== id);
}

export function songId() {
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// "Song 1", "Song 2", ...: the first number no song uses yet, so deleting a song never leads to two of the same name.
export function nextSongName(songs) {
  const taken = new Set(songs.map(s => s.name));
  let n = 1;
  while (taken.has(`Song ${n}`)) n++;
  return `Song ${n}`;
}

// Adds one combination as the last step of song `id`. Unknown id: the list is returned unchanged.
export function addToSong(songs, id, step) {
  const song = songs.find(s => s.id === id);
  return song ? updateSong(songs, id, { steps: [...song.steps, step] }) : songs;
}
