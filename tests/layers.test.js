import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, noteName, applyOverrides, setOverride, clampField, isEditable, programLabel, transposeLabel,
  zoneColours, throttle } from '../web/js/layers.js';
import { parseTimbres } from '../web/js/korg-sysex.js';
import { fakeCombi } from './helpers/fake-korg.js';

test('KEYS is the Le 61 range', () => assert.deepEqual(KEYS, { low: 36, high: 96 }));

test('noteName', () => {
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(0), 'C-1');
  assert.equal(noteName(127), 'G9');
  assert.equal(noteName(61), 'C#4');
});

test('applyOverrides changes only the named fields', () => {
  const base = fakeCombi('A', 0);
  const out = applyOverrides(base, { t1: { top: 71, volume: 50 } });
  const before = parseTimbres(base), after = parseTimbres(out);
  assert.equal(after[0].top, 71);
  assert.equal(after[0].volume, 50);
  assert.equal(after[0].bottom, before[0].bottom);
  assert.deepEqual(after.slice(1), before.slice(1));
  assert.equal(parseTimbres(base)[0].top, 59, 'base untouched');
});

test('applyOverrides ignores unknown timbres, fields, channel and non-integers', () => {
  const base = fakeCombi('A', 0);
  const out = applyOverrides(base, { t9: { top: 1 }, t1: { bogus: 1, channel: 3, top: 1.5, volume: '7' } });
  assert.deepEqual(out, base);
  assert.deepEqual(applyOverrides(base, {}), base);
});

test('setOverride returns a new object', () => {
  const a = { t1: { top: 60 } };
  const b = setOverride(a, 1, 'bottom', 40);
  assert.deepEqual(b, { t1: { top: 60, bottom: 40 } });
  assert.deepEqual(a, { t1: { top: 60 } });
  assert.deepEqual(setOverride({}, 2, 'volume', 9), { t2: { volume: 9 } });
});

test('clampField limits', () => {
  assert.equal(clampField({ top: 59, bottom: 36 }, 'bottom', 70), 59);
  assert.equal(clampField({ top: 59, bottom: 36 }, 'top', 10), 36);
  assert.equal(clampField({ top: 59, bottom: 36 }, 'top', 200), 127);
  assert.equal(clampField({ top: 59, bottom: 36 }, 'bottom', -5), 0);
  assert.equal(clampField({}, 'transpose', 30), 24);
  assert.equal(clampField({}, 'transpose', -30), -24);
  assert.equal(clampField({}, 'volume', -1), 0);
  assert.equal(clampField({}, 'volume', 300), 127);
  assert.equal(clampField({}, 'status', 2), 1);
  assert.equal(clampField({}, 'status', 0), 0);
  assert.equal(clampField({}, 'program', 130), 127);
  assert.equal(clampField({}, 'bank', 9), 3);
});

test('isEditable', () => {
  const t = parseTimbres(fakeCombi('A', 0));
  assert.deepEqual(isEditable(t[0], 4), { editable: true, reason: null });
  assert.deepEqual(isEditable(t[2], 4), { editable: true, reason: null });
  assert.deepEqual(isEditable(t[3], 4), { editable: false, reason: 'external – no sound' });
  assert.deepEqual(isEditable(t[4], 4), { editable: false, reason: 'other channel – not played from the keys' });
  assert.equal(isEditable(t[4], 1).editable, true, 'channel 0 is global channel 1');
  assert.equal(isEditable({ ...t[0], status: 3 }, 4).reason, 'external – no sound');
});

test('programLabel', () => {
  assert.equal(programLabel(0, 73, {}), 'A073');
  const names = new Array(128).fill('');
  names[73] = 'ClassicAnaPad  ';
  assert.equal(programLabel(0, 73, { A: { names } }), 'A073 ClassicAnaPad');
  assert.equal(programLabel(1, 73, { A: { names } }), 'B073');
  assert.equal(programLabel(4, 73, {}), 'GM 073');
  assert.equal(programLabel(5, 12, {}), 'GM 012');
});

test('transposeLabel', () => {
  assert.equal(transposeLabel(12), 'oct +1');
  assert.equal(transposeLabel(0), 'oct 0');
  assert.equal(transposeLabel(-24), 'oct -2');
  assert.equal(transposeLabel(7), '+7 st');
  assert.equal(transposeLabel(-5), '-5 st');
});

test('zoneColours', () => {
  const t = parseTimbres(fakeCombi('A', 0));
  const c = zoneColours(t, 4);
  assert.equal(c.length, 8);
  assert.ok(c[0] && c[1] && c[0] !== c[1]);
  assert.equal(c[2], null); assert.equal(c[3], null); assert.equal(c[4], null);
  const same = t.map(x => ({ ...x }));
  same[1].bottom = 36; same[1].top = 59;
  const c2 = zoneColours(same, 4);
  assert.equal(c2[0], c2[1]);
});

test('zoneColours copes with an all-zero record', () => {
  const t = parseTimbres(new Array(352).fill(0));
  const c = zoneColours(t, 4);
  assert.equal(c.length, 8);
});

test('throttle sends first at once, then latest per interval', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sent = [];
    const th = throttle(v => sent.push(v), 150);
    th.push(1); th.push(2); th.push(3);
    assert.deepEqual(sent, [1]);
    mock.timers.tick(150);
    assert.deepEqual(sent, [1, 3]);
    mock.timers.tick(150);
    assert.deepEqual(sent, [1, 3]);
    th.push(4);
    assert.deepEqual(sent, [1, 3, 4]);
  } finally { mock.timers.reset(); }
});

test('throttle cancel drops and flush sends now', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sent = [];
    const th = throttle(v => sent.push(v), 150);
    th.push(1); th.push(2); th.cancel();
    mock.timers.tick(300);
    assert.deepEqual(sent, [1]);
    th.push(5); th.push(6); th.flush();
    assert.deepEqual(sent, [1, 5, 6]);
    mock.timers.tick(300);
    assert.deepEqual(sent, [1, 5, 6]);
  } finally { mock.timers.reset(); }
});
