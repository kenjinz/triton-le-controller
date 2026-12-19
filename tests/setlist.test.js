import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSteps, formatSteps, stepPosition, newSong, updateSong, deleteSong } from '../web/js/setlist.js';

test('parseSteps accepts short forms, repeats and separators', () => {
  assert.deepEqual(parseSteps('A01 B08 C100 A01 C100 B08'),
    { steps: ['A001', 'B008', 'C100', 'A001', 'C100', 'B008'], invalid: [] });
  assert.deepEqual(parseSteps('A01, b8 > c100 → A1;C0').steps, ['A001', 'B008', 'C100', 'A001', 'C000']);
  assert.deepEqual(parseSteps('').steps, []);
  assert.deepEqual(parseSteps('A001 A001').steps, ['A001', 'A001']);
});

test('parseSteps reports what it could not read', () => {
  assert.deepEqual(parseSteps('A128 D001 hello B7'), { steps: ['B007'], invalid: ['A128', 'D001', 'hello'] });
});

test('formatSteps', () => {
  assert.equal(formatSteps(['A001', 'B008']), 'A001 B008');
});

test('stepPosition: starts on Next, stops at the ends', () => {
  assert.equal(stepPosition(-1, 1, 3), 0);
  assert.equal(stepPosition(-1, -1, 3), -1);
  assert.equal(stepPosition(0, 1, 3), 1);
  assert.equal(stepPosition(2, 1, 3), 2);
  assert.equal(stepPosition(0, -1, 3), 0);
  assert.equal(stepPosition(1, -1, 3), 0);
  assert.equal(stepPosition(0, 1, 0), -1);
});

test('song list helpers do not mutate', () => {
  const songs = [newSong('a', 'One'), newSong('b')];
  assert.deepEqual(songs[1], { id: 'b', name: 'New song', steps: [] });
  const updated = updateSong(songs, 'a', { steps: ['A001'] });
  assert.deepEqual(updated[0].steps, ['A001']);
  assert.deepEqual(songs[0].steps, []);
  assert.deepEqual(deleteSong(songs, 'a').map(s => s.id), ['b']);
});
