import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBI_SIZE, COMBI_CATEGORY_OFFSET, encode7, decode7, modeRequest, globalDumpRequest, combiBankDumpRequest,
  parseKorgReply, korgErrorText, parseCombiCategories, parseCombiBank } from '../web/js/korg-sysex.js';

const text16 = s => [...s.padEnd(16, ' ')].map(c => c.charCodeAt(0));

test('constants follow the TRITON Le MIDI Implementation', () => {
  assert.equal(COMBI_SIZE, 352);
  assert.equal(COMBI_CATEGORY_OFFSET, 584);
});

test('encode7/decode7 round trip', () => {
  for (const n of [0, 1, 7, 8, 352, 45056]) {
    const data = Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256);
    assert.deepEqual(decode7(encode7(data)), data, `length ${n}`);
  }
  assert.deepEqual(encode7([0x80, 1]), [0x01, 0x00, 0x01]);
});

test('request bytes on channel 4', () => {
  assert.deepEqual(modeRequest(4), [0xF0, 0x42, 0x33, 0x63, 0x12, 0xF7]);
  assert.deepEqual(globalDumpRequest(4), [0xF0, 0x42, 0x33, 0x63, 0x0E, 0x00, 0xF7]);
  assert.deepEqual(combiBankDumpRequest(4, 'C'), [0xF0, 0x42, 0x33, 0x63, 0x1D, 0x12, 0x00, 0x00, 0xF7]);
  assert.deepEqual(combiBankDumpRequest(1, 'A').slice(0, 6), [0xF0, 0x42, 0x30, 0x63, 0x1D, 0x10]);
  assert.throws(() => combiBankDumpRequest(4, 'D'), RangeError);
  assert.throws(() => modeRequest(17), RangeError);
});

test('parseKorgReply accepts this channel and model only', () => {
  assert.deepEqual(parseKorgReply([0xF0, 0x42, 0x33, 0x63, 0x42, 0x00, 0xF7], 4), { func: 0x42, body: [0] });
  assert.equal(parseKorgReply([0xF0, 0x42, 0x33, 0x63, 0x42, 0x00, 0xF7], 5), null);
  assert.equal(parseKorgReply([0xF0, 0x42, 0x33, 0x50, 0x42, 0x00, 0xF7], 4), null);
  assert.equal(parseKorgReply([0xF0, 0x7E, 0x03, 0x06, 0x02, 0x42, 0x63, 0x00, 0xF7], 4), null);
  assert.equal(parseKorgReply([0xF0, 0x42, 0x33, 0x63, 0x42, 0x00], 4), null);
});

test('korgErrorText explains error replies only', () => {
  assert.match(korgErrorText({ func: 0x24, body: [2] }), /wrong mode/);
  assert.match(korgErrorText({ func: 0x26, body: [0] }), /format/);
  assert.equal(korgErrorText({ func: 0x4D, body: [] }), null);
});

test('parseCombiBank reads 128 names and categories', () => {
  const bank = [];
  for (let i = 0; i < 128; i++) {
    const rec = new Array(COMBI_SIZE).fill(0);
    rec.splice(0, 16, ...text16(i === 3 ? '' : `Combi ${String(i).padStart(3, '0')}`));
    rec[118] = 0xF5;
    bank.push(...rec);
  }
  const combis = parseCombiBank(bank);
  assert.equal(combis.length, 128);
  assert.deepEqual(combis[7], { name: 'Combi 007', category: 5 });
  assert.deepEqual(combis[3], { name: '', category: 5 });
  assert.equal(combis[127].name, 'Combi 127');
});

test('parseCombiCategories reads 16 names at byte 584', () => {
  const global = new Array(850).fill(0x20);
  for (let i = 0; i < 16; i++) global.splice(584 + 16 * i, 16, ...text16(`Cat ${i}`));
  global.splice(584 - 16, 16, ...text16('Program cat'));
  const cats = parseCombiCategories(global);
  assert.equal(cats.length, 16);
  assert.equal(cats[0], 'Cat 0');
  assert.equal(cats[15], 'Cat 15');
});
