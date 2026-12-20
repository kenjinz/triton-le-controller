import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterPrograms } from '../web/js/programs.js';

const AT = '2026-12-20T10:00:00.000Z';
const bank = (letter, named = {}) => ({ readAt: AT, names: Array.from({ length: 128 }, (_, i) => named[i] ?? `${letter} sound ${i}`) });

test('filterPrograms: one bank, then search over all', () => {
  const programs = {
    A: bank('A', { 5: 'Choir Pad' }),
    B: bank('B', { 36: 'Slow Choir ST' }),
    D: bank('D', { 100: 'Boys CHOIR' }),
  };
  const b = filterPrograms(programs, { bank: 'B' });
  assert.equal(b.length, 128);
  assert.deepEqual(b[36], { bank: 'B', number: 36, label: 'B036 Slow Choir ST' });
  assert.ok(b.every((p, i) => p.bank === 'B' && p.number === i));

  const found = filterPrograms(programs, { bank: 'B', query: 'choir' });
  assert.deepEqual(found.map(p => p.label), ['A005 Choir Pad', 'B036 Slow Choir ST', 'D100 Boys CHOIR']);

  const c = filterPrograms(programs, { bank: 'C', query: '  ' });
  assert.equal(c.length, 128);
  assert.equal(c[10].label, 'C010');
  assert.deepEqual(filterPrograms(programs, { bank: 'A', query: 'c010' }).map(p => p.label), ['C010']);
  assert.deepEqual(filterPrograms({}, { bank: 'A' }).slice(0, 2).map(p => p.label), ['A000', 'A001']);
});
