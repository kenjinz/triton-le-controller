import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBIS } from '../web/data/combis.js';
import { defaultData } from '../web/js/store.js';
import { stepCombi, displayName, filterCombis } from '../web/js/nav.js';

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
