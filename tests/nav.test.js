import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBIS } from '../web/data/combis.js';
import { defaultData, setKorgBank, setKorgCategories } from '../web/js/store.js';
import { stepCombi, displayName, filterCombis, baseName, displayCategory, isSynced, isMine } from '../web/js/nav.js';

const by = Object.fromEntries(COMBIS.map(c => [c.id, c]));
const ids = list => list.map(c => c.id);
const isKorgOrder = list => list.every((c, i) => i === 0 || COMBIS.indexOf(list[i - 1]) < COMBIS.indexOf(c));

test('stepCombi wraps across banks', () => {
  assert.equal(stepCombi('A127', 1), 'B000');
  assert.equal(stepCombi('C127', 1), 'A000');
  assert.equal(stepCombi('A000', -1), 'C127');
  assert.equal(stepCombi('B000', -1), 'A127');
  assert.equal(stepCombi('B010', 1), 'B011');
});

test('displayName: rename, else factory name, else id', () => {
  assert.equal(displayName(by.A003, { ...defaultData(), renames: { A003: 'My Split' } }), 'My Split');
  assert.equal(displayName(by.A003, defaultData()), 'Bass&WhirlySplit');
  assert.equal(displayName({ id: 'A005', name: '' }, defaultData()), 'A005');
});

test('no filter -> just the bank', () => {
  const b = filterCombis(COMBIS, { bank: 'B' }, defaultData());
  assert.equal(b.length, 128);
  assert.equal(b[0].id, 'B000');
  assert.equal(b[127].id, 'B127');
});

test('query searches all banks, case-insensitive, in Korg order', () => {
  const r = filterCombis(COMBIS, { bank: 'A', query: 'STRINGS' }, defaultData());
  assert.ok(ids(r).includes('A001'));
  assert.ok(new Set(r.map(c => c.bank)).size > 1);
  assert.ok(isKorgOrder(r));
});

test('query matches rename, category and id', () => {
  const d = { ...defaultData(), renames: { C050: 'My Split Thing' } };
  assert.deepEqual(ids(filterCombis(COMBIS, { bank: 'A', query: 'my split' }, d)), ['C050']);
  assert.ok(ids(filterCombis(COMBIS, { bank: 'B', query: 'a003' }, d)).includes('A003'));
  const cat = filterCombis(COMBIS, { bank: 'A', query: 'rhythmic' }, d);
  assert.ok(ids(cat).includes('C127'));
});

test('whitespace-only query behaves like no query', () => {
  assert.equal(filterCombis(COMBIS, { bank: 'C', query: '   ' }, defaultData()).length, 128);
});

test('favouritesOnly across banks, in Korg order', () => {
  const d = { ...defaultData(), favourites: ['C001', 'A002'] };
  assert.deepEqual(ids(filterCombis(COMBIS, { bank: 'B', favouritesOnly: true }, d)), ['A002', 'C001']);
  assert.deepEqual(ids(filterCombis(COMBIS, { bank: 'B', favouritesOnly: true, query: 'zzz-none' }, d)), []);
});

// Bank A synced: A003 is "Korg Pad" in category 2 ("Pads"), A004 has a blank name. Bank B not synced.
function syncedA() {
  const combis = Array.from({ length: 128 }, (_, i) => ({ name: `Korg A${i}`, category: 0 }));
  combis[3] = { name: 'Korg Pad', category: 2 };
  combis[4] = { name: '', category: 1 };
  return setKorgBank(setKorgCategories(defaultData(), ['Keyboard', 'Organ', 'Pads']), 'A', combis, '2026-12-19T19:10:00.000Z');
}

test('factory names and categories for banks not synced', () => {
  const d = syncedA();
  assert.equal(isSynced('B', d), false);
  assert.equal(baseName(by.B000, d), by.B000.name);
  assert.equal(displayCategory(by.B000, d), by.B000.category);
});

test('Korg name and category for a synced bank; blank Korg name shows the id', () => {
  const d = syncedA();
  assert.equal(isSynced('A', d), true);
  assert.equal(displayName(by.A003, d), 'Korg Pad');
  assert.equal(displayCategory(by.A003, d), 'Pads');
  assert.equal(displayName(by.A004, d), 'A004');
  assert.equal(displayCategory({ id: 'A010', bank: 'A' }, setKorgCategories(d, [])), '');
});

test('a rename beats the Korg name', () => {
  const d = { ...syncedA(), renames: { A003: 'My Split' } };
  assert.equal(displayName(by.A003, d), 'My Split');
  assert.equal(baseName(by.A003, d), 'Korg Pad');
});

test('search uses Korg names and categories, not old factory names, for synced banks', () => {
  const d = syncedA();
  const find = query => ids(filterCombis(COMBIS, { bank: 'A', query }, d));
  assert.ok(!find(by.A003.name).includes('A003'));
  assert.ok(find('korg pad').includes('A003'));
  assert.ok(find('pads').includes('A003'));
});

test('isMine is true only when the stored version is switched to mine', () => {
  const entry = use => ({ base: [], overrides: {}, use });
  const d = { layers: { A001: entry('mine'), A002: entry('original') } };
  assert.equal(isMine('A001', d), true);
  assert.equal(isMine('A002', d), false);
  assert.equal(isMine('A003', d), false);
  assert.equal(isMine('A001', {}), false);
});
