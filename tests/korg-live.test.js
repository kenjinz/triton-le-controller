import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCombi, sendLive, liveReply, readProgramBanks } from '../web/js/korg-live.js';
import { fakeKorg, fakeCombi } from './helpers/fake-korg.js';

test('readCombi returns the record of the asked combination', async () => {
  const { midi, requests } = fakeKorg();
  const r = await readCombi(midi, 4, 'B', 5);
  assert.equal(r.error, null);
  assert.deepEqual(r.record, fakeCombi('B', 5));
  assert.deepEqual(requests[0], [0xF0, 0x42, 0x33, 0x63, 0x1D, 0x21, 5, 0, 0xF7]);
});

test('readCombi ignores an answer for another combination', async () => {
  const { midi } = fakeKorg();
  const wrong = { ...midi, sendSysex: async bytes => midi.sendSysex([...bytes.slice(0, 6), 6, ...bytes.slice(7)]) };
  const r = await readCombi(wrong, 4, 'B', 5, 60);
  assert.equal(r.record, null);
  assert.equal(r.error, 'No reply for B005. Try again.');
});

test('readCombi: no answer and short data', async () => {
  const none = await readCombi(fakeKorg({ answer: false }).midi, 4, 'A', 0, 30);
  assert.equal(none.error, 'No reply for A000. Try again.');
  const { midi } = fakeKorg();
  const short = { ...midi, sendSysex: async () => true,
    waitSysex: () => Promise.resolve([0xF0, 0x42, 0x33, 0x63, 0x4D, 0, 0x20, 0, 0x01, 0x02, 0xF7]) };
  assert.equal((await readCombi(short, 4, 'A', 0)).error, 'incomplete data from the Korg. Try again.');
});

test('sendLive sends the current buffer and reports ok', async () => {
  const { midi, requests } = fakeKorg();
  assert.deepEqual(await sendLive(midi, 4, fakeCombi('A', 0)), { ok: true, error: null });
  assert.deepEqual(requests[0].slice(0, 6), [0xF0, 0x42, 0x33, 0x63, 0x49, 0x00]);
});

test('sendLive: refused, silent and unsendable', async () => {
  const refused = await sendLive(fakeKorg({ refuseLive: true }).midi, 4, fakeCombi('A', 0));
  assert.equal(refused.ok, false);
  assert.match(refused.error, /wrong mode/);
  assert.deepEqual(await liveReply(fakeKorg({ answer: false }).midi, 4, 30), { ok: false, error: 'The Korg did not answer.' });
  const { midi } = fakeKorg();
  const dead = { ...midi, sendSysex: async () => false };
  assert.deepEqual(await sendLive(dead, 4, fakeCombi('A', 0)),
    { ok: false, error: 'Could not send to the MIDI port. Check the port shown at the top.' });
});

test('readProgramBanks reads in A-D order with progress and names', async () => {
  const { midi, requests } = fakeKorg();
  const progress = []; const banks = {};
  const r = await readProgramBanks(midi, { channel: 4, banks: ['D', 'A'], timeouts: { mode: 50, bank: 500 },
    onProgress: t => progress.push(t), onBank: (b, names) => { banks[b] = names; } });
  assert.deepEqual(r, { read: ['A', 'D'], error: null });
  assert.deepEqual(progress, ['Checking the Korg…', 'Reading program bank A… (1 of 2)', 'Reading program bank D… (2 of 2)']);
  assert.equal(banks.A[0], 'A000 Prog');
  assert.equal(banks.D[127], 'D127 Prog');
  assert.deepEqual(requests.map(q => q[4]), [0x12, 0x1C, 0x1C]);
});

test('readProgramBanks: no answer and other-bank replies', async () => {
  const none = await readProgramBanks(fakeKorg({ answer: false }).midi, { channel: 4, banks: ['A'], timeouts: { mode: 30 } });
  assert.deepEqual(none.read, []);
  assert.match(none.error, /did not answer/);
  const { midi } = fakeKorg();
  const wrong = { ...midi, sendSysex: async b => midi.sendSysex(b[4] === 0x1C ? [...b.slice(0, 5), 0x11, ...b.slice(6)] : b) };
  const r = await readProgramBanks(wrong, { channel: 4, banks: ['A'], timeouts: { mode: 50, bank: 60 } });
  assert.equal(r.error, 'No reply for program bank A. Try again.');
});
