import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, SCHEMA_VERSION, defaultData, loadData, saveData, setRename, toggleFavourite,
  exportData, importData, setKorgCategories, setKorgBank } from '../web/js/store.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('defaults', () => {
  assert.equal(SCHEMA_VERSION, 2);
  assert.deepEqual(defaultData(), {
    version: 2, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null,
    songs: [], activeSong: null, footswitch: { next: null, prev: null }, view: 'combis',
    korg: { categories: [], banks: {} },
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

const bankOf = prefix => Array.from({ length: 128 }, (_, i) => ({ name: `${prefix}${i}`, category: i % 16 }));
const SYNCED = '2026-12-19T19:10:00.000Z';

test('Korg names per bank survive save/load', () => {
  let d = setKorgCategories(defaultData(), ['Keyboard', 'Organ']);
  d = setKorgBank(d, 'A', bankOf('A'), SYNCED);
  const s = mem();
  saveData(s, d);
  const back = loadData(s);
  assert.deepEqual(back.korg.categories, ['Keyboard', 'Organ']);
  assert.equal(back.korg.banks.A.syncedAt, SYNCED);
  assert.deepEqual(back.korg.banks.A.combis[5], { name: 'A5', category: 5 });
  assert.equal(back.korg.banks.B, undefined);
});

test('invalid stored Korg banks are dropped on load', () => {
  const s = mem();
  s.setItem(STORAGE_KEY, JSON.stringify({ korg: {
    categories: ['ok', 7],
    banks: {
      A: { syncedAt: SYNCED, combis: bankOf('A').slice(1) },
      D: { syncedAt: SYNCED, combis: bankOf('D') },
      B: { syncedAt: 'not a date', combis: bankOf('B') },
      C: { syncedAt: SYNCED, combis: bankOf('C').map((c, i) => (i === 9 ? { name: 'x', category: 99 } : c)) },
    },
  } }));
  const d = loadData(s);
  assert.deepEqual(d.korg.banks, {});
  assert.deepEqual(d.korg.categories, ['ok', '']);
});

test('v1 data without korg loads with empty korg', () => {
  const s = mem();
  s.setItem(STORAGE_KEY, JSON.stringify({ version: 1, renames: { A001: 'x' } }));
  const d = loadData(s);
  assert.deepEqual(d.korg, { categories: [], banks: {} });
  assert.equal(d.renames.A001, 'x');
});

test('export leaves out Korg names; import gives empty korg', () => {
  const d = setKorgBank({ ...defaultData(), renames: { A001: 'x' } }, 'A', bankOf('A'), SYNCED);
  const text = exportData(d);
  assert.equal('korg' in JSON.parse(text), false);
  assert.deepEqual(importData(text).korg, { categories: [], banks: {} });
});
