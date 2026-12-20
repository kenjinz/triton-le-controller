import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteForCode, clampOctave, stepVelocity, noteName, keyLabels, VELOCITY_STEPS } from '../web/js/play.js';
import { sustainMessage } from '../web/js/korg.js';

test('noteForCode: home row from C4, black keys above, octave shift, off the end', () => {
  assert.equal(noteForCode('KeyA'), 60);
  assert.equal(noteForCode('KeyW'), 61);
  assert.equal(noteForCode('KeyJ'), 71);
  assert.equal(noteForCode('KeyK'), 72);
  assert.equal(noteForCode('Semicolon'), 76);
  assert.equal(noteForCode('KeyA', -2), 36);
  assert.equal(noteForCode('KeyA', 3), 96);
  assert.equal(noteForCode('KeyQ'), null);
  assert.equal(noteForCode('KeyZ'), null);
  assert.equal(noteForCode('Semicolon', 5), null);   // 136: off the MIDI range
  assert.equal(noteForCode('toString'), null);
});

test('clampOctave and stepVelocity', () => {
  assert.equal(clampOctave(5), 3);
  assert.equal(clampOctave(-9), -3);
  assert.equal(clampOctave(1), 1);
  assert.equal(stepVelocity(100, 1), 115);
  assert.equal(stepVelocity(100, -1), 80);
  assert.equal(stepVelocity(127, 1), 127);
  assert.equal(stepVelocity(40, -1), 40);
  assert.equal(stepVelocity(90, -1), 80);
  assert.equal(stepVelocity(90, 1), 100);
  assert.ok(VELOCITY_STEPS.every(v => v >= 1 && v <= 127));
});

test('noteName and keyLabels', () => {
  assert.equal(noteName(60), 'C4');
  assert.equal(noteName(61), 'C#4');
  assert.equal(noteName(36), 'C2');
  const labels = keyLabels(0);
  assert.equal(labels.get(60), 'A');
  assert.equal(labels.get(61), 'W');
  assert.equal(labels.get(76), ';');
  assert.equal(keyLabels(-1).get(48), 'A');
});

test('sustainMessage: CC#64 on the channel', () => {
  assert.deepEqual(sustainMessage(4, true), [0xB3, 64, 127]);
  assert.deepEqual(sustainMessage(4, false), [0xB3, 64, 0]);
});
