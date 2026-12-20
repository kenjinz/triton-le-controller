// A 61-key piano: pure geometry (testable in node) and a DOM view. No Korg knowledge here.

const BLACK_OFFSET = { 1: -0.12, 3: 0.12, 6: -0.14, 8: 0, 10: 0.14 }; // by pitch class, in white-key widths
const BLACK_WIDTH = 0.58;                                            // of a white key
const isBlack = note => note % 12 in BLACK_OFFSET;

/** Key rectangles as percentages of the full width. `low` and `high` must be white keys. */
export function keyGeometry(low, high) {
  let whites = 0;
  for (let n = low; n <= high; n++) if (!isBlack(n)) whites++;
  const w = 100 / whites;
  const keys = [];
  let index = 0;
  for (let n = low; n <= high; n++) {
    if (isBlack(n)) {
      const centre = index * w + BLACK_OFFSET[n % 12] * w; // boundary after the previous white key
      keys.push({ note: n, black: true, left: centre - BLACK_WIDTH * w / 2, width: BLACK_WIDTH * w });
    } else {
      keys.push({ note: n, black: false, left: index * w, width: w });
      index++;
    }
  }
  return keys;
}

/** Horizontal extent of the notes bottom..top on the keyboard, or null if they miss it. */
export function spanOf(geometry, bottom, top) {
  const low = geometry[0].note, high = geometry[geometry.length - 1].note;
  if (top < low || bottom > high) return null;
  const a = geometry.find(k => k.note === Math.max(bottom, low));
  const b = geometry.find(k => k.note === Math.min(top, high));
  return { left: a.left, right: b.left + b.width, clippedLow: bottom < low, clippedHigh: top > high };
}

/** The note under fraction (0..1) of the width; black keys win where they overlap. */
export function noteAt(geometry, fraction) {
  if (fraction <= 0) return geometry[0].note;
  if (fraction >= 1) return geometry[geometry.length - 1].note;
  const x = fraction * 100;
  const hit = pred => geometry.find(k => pred(k) && x >= k.left && x < k.left + k.width);
  return (hit(k => k.black) ?? hit(k => !k.black) ?? geometry[geometry.length - 1]).note;
}

/** Build the keyboard under `root`. setMarks(Map<note, string[]>) paints colour marks at the foot of keys. */
export function mountPiano(root, { low = 36, high = 96 } = {}) {
  const doc = root.ownerDocument;
  const geometry = keyGeometry(low, high);
  const element = doc.createElement('div');
  element.className = 'piano';
  const felt = doc.createElement('div');
  felt.className = 'piano-felt';
  const keys = doc.createElement('div');
  keys.className = 'piano-keys';
  const byNote = new Map();
  for (const k of geometry) {
    const el = doc.createElement('div');
    el.className = k.black ? 'pkey b' : 'pkey w';
    el.dataset.note = String(k.note);
    el.style.left = `${k.left}%`;
    el.style.width = `${k.width}%`;
    if (!k.black && k.note % 12 === 0) {
      const lab = doc.createElement('span');
      lab.className = 'piano-label';
      lab.textContent = `C${k.note / 12 - 1}`;
      el.append(lab);
    }
    keys.append(el);
    byNote.set(k.note, el);
  }
  element.append(felt, keys);
  root.append(element);

  function setMarks(marks) {
    for (const el of byNote.values()) el.querySelector('.piano-marks')?.remove();
    for (const [note, colours] of marks) {
      const el = byNote.get(note);
      if (!el || !colours.length) continue;
      const wrap = doc.createElement('div');
      wrap.className = 'piano-marks';
      for (const c of colours) {
        const m = doc.createElement('i');
        m.className = 'piano-mark';
        m.style.background = c;
        wrap.append(m);
      }
      el.append(wrap);
    }
  }
  return { element, setMarks };
}
