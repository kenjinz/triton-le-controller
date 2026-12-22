import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, SCHEMA_VERSION, defaultData, loadData, saveData, setRename, toggleFavourite,
  exportData, importData, setKorgCategories, setKorgBank, setLayer, discardLayer, setProgramBank, setLayersOpen,
  setTheme, importInto } from '../web/js/store.js';
import { fakeCombi } from './helpers/fake-korg.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('defaults', () => {
  assert.equal(SCHEMA_VERSION, 3);
  assert.deepEqual(defaultData(), {
    version: 3, renames: {}, favourites: [], port: null, channel: 4, lastSelected: null,
    songs: [], activeSong: null, footswitch: { next: null, prev: null }, view: 'combis',
    korg: { categories: [], banks: {} }, layers: {}, programs: {}, listen: { input: null, phrase: 'note' },
    layersOpen: [], theme: null,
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

const entry = () => ({ base: [...fakeCombi('A', 5)], overrides: { t1: { program: 3, bank: 1, volume: 90 }, t8: { transpose: -12 } }, use: 'mine' });
const names = prefix => Array.from({ length: 128 }, (_, i) => `${prefix}${i}`);

test('layer entry round trips; setLayer/discardLayer are pure', () => {
  const d0 = defaultData();
  const d1 = setLayer(d0, 'A005', entry());
  assert.deepEqual(d0.layers, {});
  const s = mem(); saveData(s, d1);
  assert.deepEqual(loadData(s).layers, { A005: entry() });
  const d2 = discardLayer(d1, 'A005');
  assert.deepEqual(d2.layers, {});
  assert.deepEqual(d1.layers, { A005: entry() });
});

test('invalid layer entries are dropped on load', () => {
  const bad = (patch) => ({ ...entry(), ...patch });
  const s = mem();
  s.setItem(STORAGE_KEY, JSON.stringify({ layers: {
    A001: entry(),
    A002: bad({ base: entry().base.slice(1) }),
    A003: bad({ base: entry().base.map((b, i) => (i === 7 ? 256 : b)) }),
    A004: bad({ base: entry().base.map((b, i) => (i === 7 ? 1.5 : b)) }),
    A006: bad({ use: 'both' }),
    D000: entry(), Z9: entry(), A007: 'junk',
  } }));
  assert.deepEqual(Object.keys(loadData(s).layers), ['A001']);
});

test('junk inside overrides is dropped field by field', () => {
  const s = mem();
  s.setItem(STORAGE_KEY, JSON.stringify({ layers: { A001: { ...entry(), overrides: {
    t1: { program: 3, bank: 'x', volume: 1.5, status: 1, bogus: 4, top: 96, bottom: 36 },
    t9: { program: 1 }, t2: 'junk', t3: { bogus: 1 }, t4: {}, t5: { transpose: -24 },
  } } } }));
  assert.deepEqual(loadData(s).layers.A001.overrides,
    { t1: { program: 3, status: 1, top: 96, bottom: 36 }, t5: { transpose: -24 } });
});

test('program names are kept only whole with a readable date', () => {
  const AT = '2026-12-19T20:00:00.000Z';
  let d = setProgramBank(defaultData(), 'B', names('P'), AT);
  const s = mem(); saveData(s, d);
  assert.deepEqual(loadData(s).programs, { B: { readAt: AT, names: names('P') } });
  s.setItem(STORAGE_KEY, JSON.stringify({ programs: {
    A: { readAt: AT, names: names('A').slice(1) }, B: { readAt: 'nope', names: names('B') },
    C: { readAt: AT, names: names('C').map((n, i) => (i === 3 ? 7 : n)) }, D: { readAt: AT, names: names('D') },
    E: { readAt: AT, names: names('E') },
  } }));
  assert.deepEqual(Object.keys(loadData(s).programs), ['D']);
});

test('view layers survives load; v2 data loads with empty layers and programs', () => {
  const s = mem();
  s.setItem(STORAGE_KEY, JSON.stringify({ view: 'layers' }));
  assert.equal(loadData(s).view, 'layers');
  s.setItem(STORAGE_KEY, JSON.stringify({ version: 2, renames: { A001: 'x' } }));
  const d = loadData(s);
  assert.deepEqual(d.layers, {});
  assert.deepEqual(d.programs, {});
});

test('view programs round-trips', () => {
  const s = mem();
  saveData(s, { ...defaultData(), view: 'programs' });
  assert.equal(loadData(s).view, 'programs');
});

test('export keeps layers but not programs; a layers-only file imports', () => {
  let d = setLayer(defaultData(), 'A005', entry());
  d = setProgramBank(d, 'A', names('P'), '2026-12-19T20:00:00.000Z');
  const parsed = JSON.parse(exportData(d));
  assert.equal('programs' in parsed, false);
  assert.deepEqual(parsed.layers, { A005: entry() });
  assert.deepEqual(importData(exportData(d)).layers, { A005: entry() });
  assert.deepEqual(importData(JSON.stringify({ layers: { A005: entry() } })).layers, { A005: entry() });
});

test('out-of-range override values are dropped, in-range neighbours kept', () => {
  const s = mem();
  const load = overrides => {
    s.setItem(STORAGE_KEY, JSON.stringify({ layers: { A001: { ...entry(), overrides } } }));
    return loadData(s).layers.A001.overrides;
  };
  assert.deepEqual(load({ t1: { program: -5, bank: 99, status: 2, volume: 1e9, transpose: 25, top: 300, bottom: -1 } }), {});
  assert.deepEqual(load({ t1: { program: 128, bank: 4, status: -1, volume: 128, transpose: -25, top: 128, bottom: 128, ok: 1 },
    t2: { program: 127, bank: 3, status: 1, volume: 127, transpose: -24, top: 127, bottom: 0 } }),
  { t2: { program: 127, bank: 3, status: 1, volume: 127, transpose: -24, top: 127, bottom: 0 } });
  assert.deepEqual(load({ t1: { program: 128, volume: 64 } }), { t1: { volume: 64 } });
});

test('non-object overrides load as empty', () => {
  const s = mem();
  for (const overrides of [[], 'x', 5, null]) {
    s.setItem(STORAGE_KEY, JSON.stringify({ layers: { A001: { ...entry(), overrides } } }));
    assert.deepEqual(loadData(s).layers.A001.overrides, {});
  }
});

test('listen settings: kept when valid, reset when not', () => {
  const load = raw => { const s = mem(); s.setItem(STORAGE_KEY, JSON.stringify(raw)); return loadData(s); };
  assert.deepEqual(load({ view: 'listen', listen: { input: 'dev1', phrase: 'chord' } }).listen, { input: 'dev1', phrase: 'chord' });
  assert.equal(load({ view: 'listen' }).view, 'listen');
  assert.deepEqual(load({ listen: { input: 5, phrase: 'nope' } }).listen, { input: null, phrase: 'note' });
  assert.deepEqual(load({ listen: 'x' }).listen, { input: null, phrase: 'note' });
});

const loadRaw = raw => { const s = mem(); s.setItem(STORAGE_KEY, JSON.stringify(raw)); return loadData(s); };

test('layersOpen keeps valid ids once, in order', () => {
  const d = loadRaw({ layersOpen: [{ id: 'A005', expanded: false }, { id: 'Z9' }, 'A001', { id: 'A005' }, { id: 'D000' },
    { id: 'B010', expanded: 'yes' }] });
  assert.deepEqual(d.layersOpen, [{ id: 'A005', expanded: false }, { id: 'B010', expanded: true }]);
  assert.deepEqual(loadRaw({ layersOpen: 'A000' }).layersOpen, []);
});

test('theme accepts light, dark, otherwise null', () => {
  assert.equal(loadRaw({ theme: 'dark' }).theme, 'dark');
  assert.equal(loadRaw({ theme: 'light' }).theme, 'light');
  for (const theme of ['blue', 1, null]) assert.equal(loadRaw({ theme }).theme, null, String(theme));
  assert.equal(loadRaw({}).theme, null);
});

test('export leaves out layersOpen and theme', () => {
  const out = JSON.parse(exportData({ ...defaultData(), layersOpen: [{ id: 'A000', expanded: true }], theme: 'dark' }));
  assert.equal('layersOpen' in out, false);
  assert.equal('theme' in out, false);
});

test('setLayersOpen and setTheme normalise and leave the input untouched', () => {
  const d = defaultData();
  const d1 = setLayersOpen(d, [{ id: 'A001', expanded: true }, { id: 'A001', expanded: false }, { id: 'X' }]);
  assert.deepEqual(d1.layersOpen, [{ id: 'A001', expanded: true }]);
  assert.deepEqual(d.layersOpen, []);
  const d2 = setTheme(d1, 'dark');
  assert.equal(d2.theme, 'dark');
  assert.equal(d1.theme, null);
  assert.equal(setTheme(d2, 'purple').theme, null);
});

test('importInto takes names, songs and layers from the file but keeps this PC\'s settings', () => {
  const current = { ...defaultData(), port: 'p1', channel: 7, theme: 'dark', listen: { input: 'qc', phrase: 'chord' },
    layersOpen: [{ id: 'A007', expanded: true }], renames: { A001: 'old' } };
  const imported = importData('{"renames":{"A002":"new"},"songs":[{"id":"s","name":"Amaranth","steps":["A007"]}]}');
  const d = importInto(current, imported);
  assert.deepEqual(d.renames, { A002: 'new' });
  assert.equal(d.songs[0].name, 'Amaranth');
  assert.equal(d.port, 'p1');
  assert.equal(d.channel, 7);
  assert.equal(d.theme, 'dark');
  assert.deepEqual(d.listen, { input: 'qc', phrase: 'chord' });
  assert.deepEqual(d.layersOpen, [{ id: 'A007', expanded: true }]);
  assert.equal(d.korg, current.korg);
});
