import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyGeometry, spanOf, noteAt } from '../web/js/ui/piano.js';

const W = 100 / 36;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~ ${b}`);

test('importing piano.js does not touch document', () => {
  assert.equal(typeof document, 'undefined');
});

test('36..96 gives 61 keys, 36 white, equal white width', () => {
  const g = keyGeometry(36, 96);
  assert.equal(g.length, 61);
  const whites = g.filter(k => !k.black);
  assert.equal(whites.length, 36);
  for (const k of whites) near(k.width, W);
  near(whites[0].left, 0);
  near(whites[35].left + whites[35].width, 100);
});

test('C#2 is black, 58% wide, centre left of the C2/D2 boundary', () => {
  const g = keyGeometry(36, 96);
  const cs = g.find(k => k.note === 37);
  assert.equal(cs.black, true);
  near(cs.width, W * 0.58);
  near(cs.left + cs.width / 2, W * (1 - 0.12));
  assert.ok(cs.left + cs.width / 2 < W);
});

test('black key offsets for D#, F#, G#, A#', () => {
  const g = keyGeometry(36, 96);
  const centre = n => { const k = g.find(x => x.note === n); return k.left + k.width / 2; };
  near(centre(39), W * (2 + 0.12));
  near(centre(42), W * (4 - 0.14));
  near(centre(44), W * 5);
  near(centre(46), W * (6 + 0.14));
});

test('spanOf clips to the keyboard', () => {
  const g = keyGeometry(36, 96);
  const s = spanOf(g, 0, 59);
  near(s.left, 0);
  near(s.right, 14 * W);
  assert.equal(s.clippedLow, true);
  assert.equal(s.clippedHigh, false);
  const t = spanOf(g, 84, 127);
  assert.equal(t.clippedHigh, true);
  assert.equal(t.clippedLow, false);
  near(t.right, 100);
  const u = spanOf(g, 60, 71);
  assert.equal(u.clippedLow || u.clippedHigh, false);
  near(u.left, 14 * W);
  near(u.right, 21 * W);
});

test('spanOf is null when the range misses the keyboard', () => {
  const g = keyGeometry(36, 96);
  assert.equal(spanOf(g, 97, 127), null);
  assert.equal(spanOf(g, 0, 35), null);
});

test('noteAt: white, black, clamping', () => {
  const g = keyGeometry(36, 96);
  assert.equal(noteAt(g, 0.5 / 36), 36);
  assert.equal(noteAt(g, (1 - 0.12) / 36), 37);   // inside C#2
  assert.equal(noteAt(g, 0.3 / 36), 36);          // left of the black key
  assert.equal(noteAt(g, 1.3 / 36), 38);          // D2, past the black key
  assert.equal(noteAt(g, -0.5), 36);
  assert.equal(noteAt(g, 1.5), 96);
});
