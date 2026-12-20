import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANKS, combiId, parseCombiId, selectCombiMessages, selectProgramMessages, panicMessages } from '../web/js/korg.js';

test('banks are A, B, C', () => {
  assert.deepEqual([...BANKS], ['A', 'B', 'C']);
});

test('combiId / parseCombiId', () => {
  assert.equal(combiId('A', 3), 'A003');
  assert.equal(combiId('C', 127), 'C127');
  assert.deepEqual(parseCombiId('B010'), { bank: 'B', number: 10 });
  for (const bad of ['D000', 'A128', 'a003', 'A03', '', null, undefined, 42]) assert.equal(parseCombiId(bad), null);
});

test('select on channel 4 matches the verified bytes', () => {
  assert.deepEqual(selectCombiMessages(4, 'A', 0), [[0xB3, 0x00, 0x00], [0xB3, 0x20, 0x00], [0xC3, 0x00]]);
  assert.deepEqual(selectCombiMessages(4, 'C', 127), [[0xB3, 0x00, 0x00], [0xB3, 0x20, 0x02], [0xC3, 0x7F]]);
  assert.deepEqual(selectCombiMessages(1, 'B', 5), [[0xB0, 0x00, 0x00], [0xB0, 0x20, 0x01], [0xC0, 0x05]]);
});

test('selectProgramMessages: banks A-D on CC#32 0-3', () => {
  assert.deepEqual(selectProgramMessages(4, 'B', 36), [[0xB3, 0, 0], [0xB3, 0x20, 1], [0xC3, 36]]);
  assert.deepEqual(selectProgramMessages(4, 'D', 0)[1], [0xB3, 0x20, 3]);
  assert.throws(() => selectProgramMessages(4, 'E', 0), RangeError);
  assert.throws(() => selectProgramMessages(4, 'A', 128), RangeError);
});

test('select rejects bad input', () => {
  for (const args of [[0, 'A', 0], [17, 'A', 0], [4, 'D', 0], [4, 'A', 128], [4, 'A', -1], [4, 'A', 1.5]])
    assert.throws(() => selectCombiMessages(...args), RangeError, JSON.stringify(args));
});

test('panic = All Sound Off then All Notes Off', () => {
  assert.deepEqual(panicMessages(4), [[0xB3, 120, 0], [0xB3, 123, 0]]);
  assert.throws(() => panicMessages(0), RangeError);
});
