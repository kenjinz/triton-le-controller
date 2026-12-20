import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBI_SIZE, COMBI_CATEGORY_OFFSET, encode7, decode7, modeRequest, globalDumpRequest, combiBankDumpRequest,
  parseKorgReply, korgErrorText, parseCombiCategories, parseCombiBank, combiDumpRequest, programBankDumpRequest,
  currentCombiDump, parseTimbres, withTimbre, parseProgramBank, modeChange } from '../web/js/korg-sysex.js';
import * as sysex from '../web/js/korg-sysex.js';
import { fakeCombi, fakeProgramBank } from './helpers/fake-korg.js';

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

test('single combination request', () => {
  assert.deepEqual(combiDumpRequest(4, 'B', 5), [0xF0, 0x42, 0x33, 0x63, 0x1D, 0x21, 0x05, 0x00, 0xF7]);
});
test('program bank request', () => {
  assert.deepEqual(programBankDumpRequest(4, 'D'), [0xF0, 0x42, 0x33, 0x63, 0x1C, 0x13, 0x00, 0x00, 0xF7]);
});
test('current combination dump round-trips', () => {
  const rec = fakeCombi('A', 0);
  const msg = currentCombiDump(4, rec);
  assert.deepEqual(msg.slice(0, 6), [0xF0, 0x42, 0x33, 0x63, 0x49, 0x00]);
  assert.equal(msg.at(-1), 0xF7);
  assert.deepEqual(decode7(msg.slice(6, -1)).slice(0, 352), rec);
  assert.throws(() => currentCombiDump(4, rec.slice(1)), RangeError);
});
test('parseTimbres reads the fake layout', () => {
  const t = parseTimbres(fakeCombi('A', 0));
  assert.deepEqual(t[0], { program: 1, bank: 0, channel: 16, status: 0, volume: 100, transpose: 0, top: 59, bottom: 36 });
  assert.deepEqual(t[1], { program: 2, bank: 1, channel: 16, status: 0, volume: 90, transpose: 12, top: 127, bottom: 60 });
  assert.equal(t[2].status, 1); assert.equal(t[3].status, 2); assert.equal(t[4].channel, 0);
});
test('withTimbre writes only the given fields and keeps the channel bits', () => {
  const rec = fakeCombi('A', 0);
  const out = withTimbre(rec, 1, { status: 1, transpose: -12, top: 71 });
  const t = parseTimbres(out)[0];
  assert.deepEqual([t.status, t.channel, t.transpose, t.top, t.bottom], [1, 16, -12, 71, 36]);
  assert.notEqual(out, rec); assert.equal(parseTimbres(rec)[0].status, 0);
});
test('program bank names', () => {
  const names = parseProgramBank(fakeProgramBank('C'));
  assert.equal(names.length, 128); assert.equal(names[73], 'C073 Prog');
});
test('modeChange builds 4E 02 / 4E 00', () => {
  assert.deepEqual(modeChange(4, 'program'), [0xF0, 0x42, 0x33, 0x63, 0x4E, 0x02, 0xF7]);
  assert.deepEqual(modeChange(1, 'combi'), [0xF0, 0x42, 0x30, 0x63, 0x4E, 0x00, 0xF7]);
  assert.throws(() => modeChange(4, 'edit'), RangeError);
});
// Every exported builder (name ending in Request or Dump) with sample arguments; a new builder fails here until it
// is given some, so it is checked too.
const SAMPLE_ARGS = {
  modeRequest: [[4], [1], [16]],
  globalDumpRequest: [[4]],
  combiBankDumpRequest: ['A', 'B', 'C'].map(b => [4, b]),
  combiDumpRequest: ['A', 'B', 'C'].flatMap(b => [[4, b, 0], [4, b, 127]]),
  programBankDumpRequest: ['A', 'B', 'C', 'D'].map(b => [4, b]),
  modeChange: [[4, 'program'], [4, 'combi']],
  currentCombiDump: [[4, fakeCombi('A', 0)], [1, fakeCombi('C', 127)]],
};
test('no builder can produce a write or memory dump', () => {
  const builders = Object.entries(sysex).filter(([name, fn]) => typeof fn === 'function' && /(Request|Dump|Change)$/.test(name));
  assert.ok(builders.length >= 6, builders.map(([n]) => n).join());
  for (const [name, fn] of builders) {
    assert.ok(SAMPLE_ARGS[name], `${name}: add sample arguments to SAMPLE_ARGS`);
    for (const args of SAMPLE_ARGS[name]) {
      const msg = fn(...args);
      assert.equal(msg[0], 0xF0, name);
      assert.ok(![0x11, 0x1A, 0x4C, 0x4D, 0x50].includes(msg[4]), `${name} builds function ${msg[4].toString(16)}`);
    }
  }
});
