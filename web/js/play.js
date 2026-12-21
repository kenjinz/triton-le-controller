// Playing the Korg from the PC keyboard: which key plays which note. Uses KeyboardEvent.code (the physical key), so
// it works the same on QWERTY, AZERTY or any layout. Pure.
//
//   W E   T Y U   O P        black keys
//  A S D F G H J K L ;       white keys: A = C, K = the C above
//  Z / X = octave down / up, C / V = softer / harder

const OFFSETS = Object.freeze({
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
  KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16,
});
export const OCTAVE_KEYS = Object.freeze({ KeyZ: -1, KeyX: 1 });
export const VELOCITY_KEYS = Object.freeze({ KeyC: -1, KeyV: 1 });
export const MIN_OCTAVE = -3, MAX_OCTAVE = 3;   // relative to C4 (middle C) on the A key
export const VELOCITY_STEPS = Object.freeze([40, 64, 80, 100, 115, 127]);

// The note for a physical key at an octave shift, or null when the key plays nothing (or falls off 0..127).
export function noteForCode(code, octave = 0) {
  if (!Object.hasOwn(OFFSETS, code)) return null;
  const note = 60 + octave * 12 + OFFSETS[code];
  return note >= 0 && note <= 127 ? note : null;
}

export function clampOctave(octave) {
  return Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, octave));
}

// One step softer (-1) or harder (+1) along VELOCITY_STEPS, from whatever the velocity is now.
export function stepVelocity(velocity, delta) {
  const i = VELOCITY_STEPS.findIndex(v => v >= velocity);
  const last = VELOCITY_STEPS.length - 1;
  let next;
  if (i < 0) next = delta < 0 ? last - 1 : last;                   // above the top step
  else if (VELOCITY_STEPS[i] === velocity) next = i + delta;        // on a step: the neighbour
  else next = delta > 0 ? i : i - 1;                                // between two: the one in that direction
  return VELOCITY_STEPS[Math.max(0, Math.min(last, next))];
}

// Note names for labels: 60 → "C4".
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(note) {
  return `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

// Which on-screen key each PC key plays at this octave (for the little letters on the piano).
export function keyLabels(octave = 0) {
  const labels = new Map();
  for (const code of Object.keys(OFFSETS)) {
    const note = noteForCode(code, octave);
    if (note !== null) labels.set(note, code === 'Semicolon' ? ';' : code.slice(3));
  }
  return labels;
}
