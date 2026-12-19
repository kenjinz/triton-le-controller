import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, SCHEMA_VERSION, defaultData, loadData, saveData, setRename, toggleFavourite,
  exportData, importData } from '../web/js/store.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('defaults', () => {
  assert.equal(SCHEMA_VERSION, 1);
  assert.deepEqual(defaultData(), {
    version: 1, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null,
    songs: [], activeSong: null, footswitch: { next: null, prev: null }, view: 'combis',
  });
  assert.deepEqual(loadData(mem()), defaultData());
});

test('corrupt or non-object storage loads defaults', () => {
  for (const raw of ['{nope', '42', 'null', '[]']) {
    const s = mem(); s.setItem(STORAGE_KEY, raw);
    assert.deepEqual(loadData(s), defaultData(), raw);
  }
});

test('missing fields are filled and invalid ids dropped on load', () => {
  const s = mem();
  s.setItem(STORAGE_KEY, JSON.stringify({ renames: { A001: 'x', Q1: 'y' }, favourites: ['B002', 'D000'], lastSelected: 'Z' }));
  const d = loadData(s);
  assert.deepEqual(d.renames, { A001: 'x' });
  assert.deepEqual(d.favourites, ['B002']);
  assert.equal(d.channel, 4);
  assert.equal(d.lastSelected, null);
});

test('save/load round trip', () => {
  const s = mem();
  const d = { ...defaultData(), renames: { C010: 'Pad' }, favourites: ['A001'], port: 'p1', channel: 7, lastSelected: 'B005' };
  saveData(s, d);
  assert.deepEqual(loadData(s), d);
});

test('setRename trims, empty reverts, input untouched', () => {
  const d = defaultData();
  const d1 = setRename(d, 'A003', '  My Split ');
  assert.equal(d1.renames.A003, 'My Split');
  assert.deepEqual(d.renames, {});
  const d2 = setRename(d1, 'A003', '   ');
  assert.equal('A003' in d2.renames, false);
  assert.equal(d1.renames.A003, 'My Split');
});

test('toggleFavourite toggles and keeps Korg order', () => {
  let d = toggleFavourite(toggleFavourite(defaultData(), 'B001'), 'B001');
  assert.deepEqual(d.favourites, []);
  for (const id of ['C000', 'A005', 'B001']) d = toggleFavourite(d, id);
  assert.deepEqual(d.favourites, ['A005', 'B001', 'C000']);
});

test('export/import round trip', () => {
  const d = { ...defaultData(), renames: { A003: 'My Split' }, favourites: ['A003', 'C127'], channel: 4 };
  assert.deepEqual(importData(exportData(d)), d);
});

test('bad imports throw a readable error', () => {
  for (const text of ['not json', '{"foo":1}', '[]', 'null'])
    assert.throws(() => importData(text), /^Error: Import failed:/, text);
});

test('import drops invalid ids and clamps channel', () => {
  const d = importData('{"renames":{"A001":"x","Z999":"y"},"favourites":["D000","A002"],"channel":40}');
  assert.deepEqual(d.renames, { A001: 'x' });
  assert.deepEqual(d.favourites, ['A002']);
  assert.equal(d.channel, 16);
  assert.equal(importData('{"renames":{},"favourites":[],"channel":"x"}').channel, 4);
});

test('songs, footswitch and view round trip; bad entries dropped', () => {
  const s = mem();
  const d = {
    ...defaultData(),
    songs: [{ id: 's1', name: 'Gig opener', steps: ['A001', 'B008', 'C100', 'A001'] }],
    activeSong: 's1',
    footswitch: { next: { kind: 'cc', channel: 4, cc: 82, downHigh: true }, prev: null },
    view: 'songs',
  };
  saveData(s, d);
  assert.deepEqual(loadData(s), d);
  s.setItem(STORAGE_KEY, JSON.stringify({
    songs: [{ id: 's1', name: ' ', steps: ['A001', 'D000'] }, { id: 's1', name: 'dup' }, 'junk', { name: 'no id' }],
    activeSong: 'gone', footswitch: { next: { kind: 'cc', channel: 4, cc: 0 } }, view: 'x',
  }));
  const l = loadData(s);
  assert.deepEqual(l.songs, [{ id: 's1', name: 'Untitled song', steps: ['A001'] }]);
  assert.equal(l.activeSong, null);
  assert.deepEqual(l.footswitch, { next: null, prev: null });
  assert.equal(l.view, 'combis');
});

test('a songs-only file can be imported', () => {
  assert.deepEqual(importData('{"songs":[{"id":"a","name":"X","steps":["B008"]}]}').songs,
    [{ id: 'a', name: 'X', steps: ['B008'] }]);
});
